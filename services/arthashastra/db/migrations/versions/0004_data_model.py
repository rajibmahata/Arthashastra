"""Data model (M2): accounts, payment IDs, ingest, transactions, categories, rules, merchant
directory, recurring series, loans, portfolio, alerts, chat and settings.

Ownership (plan M2 D8): composite (user_id, id) foreign keys between user rows. Categories and
instruments may be shared (user_id NULL), so references to them go through the
require_same_owner trigger, and their owner cannot change.

Revision ID: 0004
Revises: 0003
"""
import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0004"
down_revision = "0003"
branch_labels = None
depends_on = None

# (table with the reference, column, referenced table)
OWNER_CHECKS = (
    ("categories", "parent_id", "categories"),
    ("merchant_directory", "category_id", "categories"),
    ("transactions", "category_id", "categories"),
    ("transactions", "subcategory_id", "categories"),
    ("holdings", "instrument_id", "instruments"),
    ("investment_txns", "instrument_id", "instruments"),
)
OWNER_FIXED = ("categories", "instruments")


def _owner_triggers() -> None:
    op.execute(
        """
        CREATE FUNCTION require_same_owner() RETURNS trigger LANGUAGE plpgsql AS $$
        DECLARE
          ref uuid := (to_jsonb(NEW) ->> TG_ARGV[1])::uuid;
          allowed boolean;
        BEGIN
          IF ref IS NULL THEN
            RETURN NEW;
          END IF;
          EXECUTE format(
            'SELECT EXISTS (SELECT 1 FROM %I WHERE id = $1 '
            'AND (user_id IS NULL OR user_id = $2))', TG_ARGV[0]
          ) INTO allowed USING ref, NEW.user_id;
          IF NOT allowed THEN
            RAISE EXCEPTION 'referenced % row belongs to another user', TG_ARGV[0]
              USING ERRCODE = 'foreign_key_violation';
          END IF;
          RETURN NEW;
        END
        $$
        """
    )
    op.execute(
        """
        CREATE FUNCTION owner_is_fixed() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
          RAISE EXCEPTION 'the owner of a % row cannot change', TG_TABLE_NAME
            USING ERRCODE = 'foreign_key_violation';
        END
        $$
        """
    )
    for table, column, target in OWNER_CHECKS:
        op.execute(
            f"CREATE TRIGGER {table}_{column}_owner BEFORE INSERT OR UPDATE OF user_id, {column} "
            f"ON {table} FOR EACH ROW EXECUTE FUNCTION require_same_owner('{target}', '{column}')"
        )
    for table in OWNER_FIXED:
        op.execute(
            f"CREATE TRIGGER {table}_owner_fixed BEFORE UPDATE OF user_id ON {table} "
            "FOR EACH ROW WHEN (OLD.user_id IS DISTINCT FROM NEW.user_id) "
            "EXECUTE FUNCTION owner_is_fixed()"
        )


def upgrade() -> None:
    op.create_table('accounts',
    sa.Column('id', sa.UUID(), nullable=False),
    sa.Column('user_id', sa.UUID(), nullable=False),
    sa.Column('kind', sa.String(length=16), nullable=False),
    sa.Column('institution', sa.String(length=64), nullable=False),
    sa.Column('last4_enc', sa.LargeBinary(), nullable=True),
    sa.Column('last4_hmac', sa.LargeBinary(), nullable=True),
    sa.Column('display_name_enc', sa.LargeBinary(), nullable=True),
    sa.Column('is_own', sa.Boolean(), server_default=sa.text('true'), nullable=False),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.CheckConstraint("institution !~ '[0-9]([ ._/-]?[0-9]){4}'", name=op.f('ck_accounts_institution_digits')),
    sa.CheckConstraint("kind NOT IN ('bank', 'card') OR last4_enc IS NOT NULL", name=op.f('ck_accounts_last4_required')),
    sa.CheckConstraint('"kind" IN (\'bank\', \'card\', \'wallet\', \'loan\', \'demat\')', name=op.f('ck_accounts_kind')),
    sa.CheckConstraint('(last4_enc IS NULL) = (last4_hmac IS NULL)', name=op.f('ck_accounts_last4_pair')),
    sa.ForeignKeyConstraint(['user_id'], ['users.id'], name=op.f('fk_accounts_user_id_users'), ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id', name=op.f('pk_accounts')),
    sa.UniqueConstraint('user_id', 'id', name='uq_accounts_user_id_id')
    )
    op.create_index('uq_accounts_identity', 'accounts', ['user_id', 'kind', sa.literal_column('lower(institution)'), 'last4_hmac'], unique=True, postgresql_nulls_not_distinct=True)
    op.create_table('alerts',
    sa.Column('id', sa.UUID(), nullable=False),
    sa.Column('user_id', sa.UUID(), nullable=False),
    sa.Column('kind', sa.String(length=32), nullable=False),
    sa.Column('ref_table', sa.String(length=64), nullable=True),
    sa.Column('ref_id', sa.UUID(), nullable=True),
    sa.Column('due_at', sa.DateTime(timezone=True), nullable=False),
    sa.Column('payload', postgresql.JSONB(astext_type=sa.Text()), server_default=sa.text("'{}'::jsonb"), nullable=False),
    sa.Column('status', sa.String(length=16), nullable=False),
    sa.Column('sent_at', sa.DateTime(timezone=True), nullable=True),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.CheckConstraint('"status" IN (\'pending\', \'sent\', \'dismissed\', \'snoozed\')', name=op.f('ck_alerts_status')),
    sa.ForeignKeyConstraint(['user_id'], ['users.id'], name=op.f('fk_alerts_user_id_users'), ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id', name=op.f('pk_alerts'))
    )
    op.create_index('ix_alerts_user_id_status_due_at', 'alerts', ['user_id', 'status', 'due_at'], unique=False)
    op.create_index('uq_alerts_subject', 'alerts', ['user_id', 'kind', 'ref_table', 'ref_id', 'due_at'], unique=True, postgresql_nulls_not_distinct=True)
    op.create_table('categories',
    sa.Column('id', sa.UUID(), nullable=False),
    sa.Column('user_id', sa.UUID(), nullable=True),
    sa.Column('parent_id', sa.UUID(), nullable=True),
    sa.Column('level', sa.Integer(), nullable=False),
    sa.Column('key', sa.String(length=64), nullable=True),
    sa.Column('name', sa.String(length=64), nullable=False),
    sa.Column('flow_type', sa.String(length=16), nullable=False),
    sa.Column('is_system', sa.Boolean(), server_default=sa.text('false'), nullable=False),
    sa.Column('sort', sa.Integer(), server_default='0', nullable=False),
    sa.Column('active', sa.Boolean(), server_default=sa.text('true'), nullable=False),
    sa.Column('seed_version', sa.Integer(), nullable=True),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.CheckConstraint('"flow_type" IN (\'income\', \'spending\', \'emi\', \'investment\', \'transfer_person\', \'own_move\', \'refund\')', name=op.f('ck_categories_flow_type')),
    sa.CheckConstraint('(key IS NULL) = (user_id IS NOT NULL)', name=op.f('ck_categories_key_is_system')),
    sa.CheckConstraint('(level = 1) = (parent_id IS NULL)', name=op.f('ck_categories_parent')),
    sa.CheckConstraint('is_system = (user_id IS NULL)', name=op.f('ck_categories_is_system')),
    sa.CheckConstraint('level > 1 OR user_id IS NULL', name=op.f('ck_categories_level1_is_system')),
    sa.CheckConstraint('level BETWEEN 1 AND 3', name=op.f('ck_categories_level')),
    sa.ForeignKeyConstraint(['parent_id'], ['categories.id'], name=op.f('fk_categories_parent_id_categories')),
    sa.ForeignKeyConstraint(['user_id'], ['users.id'], name=op.f('fk_categories_user_id_users'), ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id', name=op.f('pk_categories')),
    sa.UniqueConstraint('key', name='uq_categories_key')
    )
    op.create_index('ix_categories_user_id_parent_id', 'categories', ['user_id', 'parent_id'], unique=False)
    op.create_index('uq_categories_user_name', 'categories', ['user_id', 'parent_id', sa.literal_column('lower(name)')], unique=True, postgresql_where=sa.text('user_id IS NOT NULL'))
    op.create_table('chat_messages',
    sa.Column('id', sa.UUID(), nullable=False),
    sa.Column('user_id', sa.UUID(), nullable=False),
    sa.Column('session_id', sa.UUID(), nullable=False),
    sa.Column('role', sa.String(length=16), nullable=False),
    sa.Column('content_enc', sa.LargeBinary(), nullable=False),
    sa.Column('tool_calls_enc', sa.LargeBinary(), nullable=True),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.CheckConstraint('"role" IN (\'system\', \'user\', \'assistant\', \'tool\')', name=op.f('ck_chat_messages_role')),
    sa.ForeignKeyConstraint(['user_id'], ['users.id'], name=op.f('fk_chat_messages_user_id_users'), ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id', name=op.f('pk_chat_messages'))
    )
    op.create_index('ix_chat_messages_user_id_session_id', 'chat_messages', ['user_id', 'session_id', 'created_at'], unique=False)
    op.create_table('counterparties',
    sa.Column('id', sa.UUID(), nullable=False),
    sa.Column('user_id', sa.UUID(), nullable=False),
    sa.Column('kind', sa.String(length=16), nullable=False),
    sa.Column('name_enc', sa.LargeBinary(), nullable=False),
    sa.Column('name_hmac', sa.LargeBinary(), nullable=False),
    sa.Column('normalized_hmac', sa.LargeBinary(), nullable=False),
    sa.Column('display_alias_enc', sa.LargeBinary(), nullable=True),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.CheckConstraint('"kind" IN (\'merchant\', \'person\', \'own\', \'bank\', \'nbfc\', \'amc\', \'rta\', \'broker\', \'insurer\', \'govt\')', name=op.f('ck_counterparties_kind')),
    sa.ForeignKeyConstraint(['user_id'], ['users.id'], name=op.f('fk_counterparties_user_id_users'), ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id', name=op.f('pk_counterparties')),
    sa.UniqueConstraint('user_id', 'id', name='uq_counterparties_user_id_id'),
    sa.UniqueConstraint('user_id', 'name_hmac', name='uq_counterparties_user_id_name_hmac')
    )
    op.create_index('ix_counterparties_user_id_normalized_hmac', 'counterparties', ['user_id', 'normalized_hmac'], unique=False)
    op.create_table('instruments',
    sa.Column('id', sa.UUID(), nullable=False),
    sa.Column('user_id', sa.UUID(), nullable=True),
    sa.Column('isin', sa.String(length=12), nullable=True),
    sa.Column('amfi_code', sa.String(length=16), nullable=True),
    sa.Column('name', sa.String(length=200), nullable=False),
    sa.Column('kind', sa.String(length=16), nullable=False),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.CheckConstraint('"kind" IN (\'mf\', \'equity\', \'etf\', \'bond\')', name=op.f('ck_instruments_kind')),
    sa.ForeignKeyConstraint(['user_id'], ['users.id'], name=op.f('fk_instruments_user_id_users'), ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id', name=op.f('pk_instruments')),
    sa.UniqueConstraint('isin', name='uq_instruments_isin')
    )
    op.create_index('ix_instruments_amfi_code', 'instruments', ['amfi_code'], unique=False)
    op.create_index('ix_instruments_user_id', 'instruments', ['user_id'], unique=False)
    op.create_table('llm_usage',
    sa.Column('id', sa.UUID(), nullable=False),
    sa.Column('user_id', sa.UUID(), nullable=False),
    sa.Column('purpose', sa.String(length=16), nullable=False),
    sa.Column('input_tokens', sa.Integer(), nullable=False),
    sa.Column('output_tokens', sa.Integer(), nullable=False),
    sa.Column('cost_micro_usd', sa.BigInteger(), nullable=False),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.CheckConstraint('"purpose" IN (\'classify\', \'chat\', \'report\')', name=op.f('ck_llm_usage_purpose')),
    sa.CheckConstraint('input_tokens >= 0 AND output_tokens >= 0 AND cost_micro_usd >= 0', name=op.f('ck_llm_usage_counts')),
    sa.ForeignKeyConstraint(['user_id'], ['users.id'], name=op.f('fk_llm_usage_user_id_users'), ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id', name=op.f('pk_llm_usage'))
    )
    op.create_index('ix_llm_usage_user_id_created_at', 'llm_usage', ['user_id', 'created_at'], unique=False)
    op.create_table('other_assets',
    sa.Column('id', sa.UUID(), nullable=False),
    sa.Column('user_id', sa.UUID(), nullable=False),
    sa.Column('kind', sa.String(length=16), nullable=False),
    sa.Column('name_enc', sa.LargeBinary(), nullable=False),
    sa.Column('value_paise', sa.BigInteger(), nullable=False),
    sa.Column('maturity_on', sa.Date(), nullable=True),
    sa.Column('premium_due_on', sa.Date(), nullable=True),
    sa.Column('source', sa.String(length=16), nullable=False),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.CheckConstraint('"kind" IN (\'fd\', \'rd\', \'ppf\', \'epf\', \'nps\', \'gold\', \'insurance\', \'other\')', name=op.f('ck_other_assets_kind')),
    sa.CheckConstraint('"source" IN (\'excel\', \'manual\')', name=op.f('ck_other_assets_source')),
    sa.CheckConstraint('value_paise >= 0', name=op.f('ck_other_assets_value')),
    sa.ForeignKeyConstraint(['user_id'], ['users.id'], name=op.f('fk_other_assets_user_id_users'), ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id', name=op.f('pk_other_assets'))
    )
    op.create_index('ix_other_assets_user_id_kind', 'other_assets', ['user_id', 'kind'], unique=False)
    op.create_table('push_subscriptions',
    sa.Column('id', sa.UUID(), nullable=False),
    sa.Column('user_id', sa.UUID(), nullable=False),
    sa.Column('endpoint_enc', sa.LargeBinary(), nullable=False),
    sa.Column('endpoint_hmac', sa.LargeBinary(), nullable=False),
    sa.Column('p256dh_enc', sa.LargeBinary(), nullable=False),
    sa.Column('auth_enc', sa.LargeBinary(), nullable=False),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.ForeignKeyConstraint(['user_id'], ['users.id'], name=op.f('fk_push_subscriptions_user_id_users'), ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id', name=op.f('pk_push_subscriptions')),
    sa.UniqueConstraint('user_id', 'endpoint_hmac', name='uq_push_subscriptions_user_id_endpoint_hmac')
    )
    op.create_table('raw_events',
    sa.Column('id', sa.UUID(), nullable=False),
    sa.Column('user_id', sa.UUID(), nullable=False),
    sa.Column('source', sa.String(length=16), nullable=False),
    sa.Column('sender', sa.String(length=32), nullable=True),
    sa.Column('body_enc', sa.LargeBinary(), nullable=True),
    sa.Column('body_hmac', sa.LargeBinary(), nullable=False),
    sa.Column('received_at', sa.DateTime(timezone=True), nullable=False),
    sa.Column('status', sa.String(length=16), nullable=False),
    sa.Column('error', sa.String(length=64), nullable=True),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.CheckConstraint("error ~ '^[a-z0-9_.]{1,64}$'", name=op.f('ck_raw_events_error_code')),
    sa.CheckConstraint("status <> 'parsed' OR body_enc IS NULL", name=op.f('ck_raw_events_parsed_keeps_no_body')),
    sa.CheckConstraint('"source" IN (\'sms\', \'statement\', \'manual\', \'shortcut\', \'cas\', \'excel\')', name=op.f('ck_raw_events_source')),
    sa.CheckConstraint('"status" IN (\'received\', \'parsed\', \'parse_failed\', \'ignored\')', name=op.f('ck_raw_events_status')),
    sa.ForeignKeyConstraint(['user_id'], ['users.id'], name=op.f('fk_raw_events_user_id_users'), ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id', name=op.f('pk_raw_events')),
    sa.UniqueConstraint('user_id', 'body_hmac', name='uq_raw_events_user_id_body_hmac'),
    sa.UniqueConstraint('user_id', 'id', name='uq_raw_events_user_id_id')
    )
    op.create_index('ix_raw_events_received_at_with_body', 'raw_events', ['received_at'], unique=False, postgresql_where=sa.text('body_enc IS NOT NULL'))
    op.create_index('ix_raw_events_user_id_status_received_at', 'raw_events', ['user_id', 'status', 'received_at'], unique=False)
    op.create_table('rules',
    sa.Column('id', sa.UUID(), nullable=False),
    sa.Column('user_id', sa.UUID(), nullable=True),
    sa.Column('key', sa.String(length=64), nullable=True),
    sa.Column('priority', sa.Integer(), nullable=False),
    sa.Column('layer', sa.String(length=16), nullable=False),
    sa.Column('conditions', postgresql.JSONB(astext_type=sa.Text()), nullable=False),
    sa.Column('action', postgresql.JSONB(astext_type=sa.Text()), nullable=False),
    sa.Column('created_by', sa.String(length=16), nullable=False),
    sa.Column('active', sa.Boolean(), server_default=sa.text('true'), nullable=False),
    sa.Column('hits', sa.BigInteger(), server_default='0', nullable=False),
    sa.Column('seed_version', sa.Integer(), nullable=True),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.CheckConstraint("(created_by = 'system') = (user_id IS NULL)", name=op.f('ck_rules_creator')),
    sa.CheckConstraint('"created_by" IN (\'system\', \'user\')', name=op.f('ck_rules_created_by')),
    sa.CheckConstraint('"layer" IN (\'user\', \'ownership\', \'structural\', \'recurrence\', \'directory\', \'ml\', \'llm\', \'review\')', name=op.f('ck_rules_layer')),
    sa.CheckConstraint('(key IS NULL) = (user_id IS NOT NULL)', name=op.f('ck_rules_key_is_system')),
    sa.CheckConstraint('hits >= 0', name=op.f('ck_rules_hits')),
    sa.ForeignKeyConstraint(['user_id'], ['users.id'], name=op.f('fk_rules_user_id_users'), ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id', name=op.f('pk_rules')),
    sa.UniqueConstraint('key', name='uq_rules_key')
    )
    op.create_index('ix_rules_user_id_layer_priority', 'rules', ['user_id', 'layer', 'priority'], unique=False)
    op.create_table('settings',
    sa.Column('id', sa.UUID(), nullable=False),
    sa.Column('user_id', sa.UUID(), nullable=False),
    sa.Column('key', sa.String(length=64), nullable=False),
    sa.Column('value', postgresql.JSONB(astext_type=sa.Text()), nullable=False),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.ForeignKeyConstraint(['user_id'], ['users.id'], name=op.f('fk_settings_user_id_users'), ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id', name=op.f('pk_settings')),
    sa.UniqueConstraint('user_id', 'key', name='uq_settings_user_id_key')
    )
    op.create_table('uploads',
    sa.Column('id', sa.UUID(), nullable=False),
    sa.Column('user_id', sa.UUID(), nullable=False),
    sa.Column('kind', sa.String(length=16), nullable=False),
    sa.Column('filename_enc', sa.LargeBinary(), nullable=False),
    sa.Column('sha256', sa.LargeBinary(), nullable=False),
    sa.Column('status', sa.String(length=16), nullable=False),
    sa.Column('parsed_count', sa.Integer(), server_default='0', nullable=False),
    sa.Column('error', sa.String(length=64), nullable=True),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.CheckConstraint("error ~ '^[a-z0-9_.]{1,64}$'", name=op.f('ck_uploads_error_code')),
    sa.CheckConstraint('"kind" IN (\'statement\', \'cas\', \'excel\')', name=op.f('ck_uploads_kind')),
    sa.CheckConstraint('"status" IN (\'processing\', \'done\', \'failed\')', name=op.f('ck_uploads_status')),
    sa.CheckConstraint('parsed_count >= 0', name=op.f('ck_uploads_parsed_count')),
    sa.ForeignKeyConstraint(['user_id'], ['users.id'], name=op.f('fk_uploads_user_id_users'), ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id', name=op.f('pk_uploads'))
    )
    op.create_index('ix_uploads_user_id_created_at', 'uploads', ['user_id', 'created_at'], unique=False)
    op.create_index('ix_uploads_user_id_sha256', 'uploads', ['user_id', 'sha256'], unique=False)
    op.create_table('holdings',
    sa.Column('id', sa.UUID(), nullable=False),
    sa.Column('user_id', sa.UUID(), nullable=False),
    sa.Column('instrument_id', sa.UUID(), nullable=False),
    sa.Column('folio_enc', sa.LargeBinary(), nullable=True),
    sa.Column('folio_hmac', sa.LargeBinary(), nullable=True),
    sa.Column('units', sa.Numeric(precision=18, scale=4), nullable=False),
    sa.Column('value_paise', sa.BigInteger(), nullable=False),
    sa.Column('nav', sa.Numeric(precision=18, scale=4), nullable=True),
    sa.Column('as_of', sa.Date(), nullable=False),
    sa.Column('source', sa.String(length=16), nullable=False),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.CheckConstraint('"source" IN (\'cams\', \'kfin\', \'nsdl\', \'cdsl\')', name=op.f('ck_holdings_source')),
    sa.CheckConstraint('(folio_enc IS NULL) = (folio_hmac IS NULL)', name=op.f('ck_holdings_folio_pair')),
    sa.CheckConstraint('units >= 0', name=op.f('ck_holdings_units')),
    sa.CheckConstraint('value_paise >= 0', name=op.f('ck_holdings_value')),
    sa.ForeignKeyConstraint(['instrument_id'], ['instruments.id'], name=op.f('fk_holdings_instrument_id_instruments')),
    sa.ForeignKeyConstraint(['user_id'], ['users.id'], name=op.f('fk_holdings_user_id_users'), ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id', name=op.f('pk_holdings'))
    )
    op.create_index('uq_holdings_position', 'holdings', ['user_id', 'instrument_id', 'folio_hmac', 'as_of', 'source'], unique=True, postgresql_nulls_not_distinct=True)
    op.create_table('loans',
    sa.Column('id', sa.UUID(), nullable=False),
    sa.Column('user_id', sa.UUID(), nullable=False),
    sa.Column('account_id', sa.UUID(), nullable=True),
    sa.Column('lender', sa.String(length=64), nullable=False),
    sa.Column('principal_paise', sa.BigInteger(), nullable=False),
    sa.Column('emi_paise', sa.BigInteger(), nullable=False),
    sa.Column('start_on', sa.Date(), nullable=True),
    sa.Column('end_on', sa.Date(), nullable=True),
    sa.Column('source', sa.String(length=16), nullable=False),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.CheckConstraint("lender !~ '[0-9]([ ._/-]?[0-9]){4}'", name=op.f('ck_loans_lender_digits')),
    sa.CheckConstraint('"source" IN (\'excel\', \'manual\')', name=op.f('ck_loans_source')),
    sa.CheckConstraint('emi_paise > 0', name=op.f('ck_loans_emi')),
    sa.CheckConstraint('end_on >= start_on', name=op.f('ck_loans_dates')),
    sa.CheckConstraint('principal_paise > 0', name=op.f('ck_loans_principal')),
    sa.ForeignKeyConstraint(['user_id', 'account_id'], ['accounts.user_id', 'accounts.id'], name='fk_loans_account_id_accounts'),
    sa.ForeignKeyConstraint(['user_id'], ['users.id'], name=op.f('fk_loans_user_id_users'), ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id', name=op.f('pk_loans'))
    )
    op.create_index('ix_loans_user_id_account_id', 'loans', ['user_id', 'account_id'], unique=False)
    op.create_table('merchant_directory',
    sa.Column('id', sa.UUID(), nullable=False),
    sa.Column('user_id', sa.UUID(), nullable=True),
    sa.Column('key', sa.String(length=64), nullable=True),
    sa.Column('pattern', sa.String(length=64), nullable=False),
    sa.Column('normalized_name', sa.String(length=64), nullable=False),
    sa.Column('category_id', sa.UUID(), nullable=True),
    sa.Column('kind', sa.String(length=16), nullable=False),
    sa.Column('active', sa.Boolean(), server_default=sa.text('true'), nullable=False),
    sa.Column('seed_version', sa.Integer(), nullable=True),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.CheckConstraint('"kind" IN (\'merchant\', \'person\', \'own\', \'bank\', \'nbfc\', \'amc\', \'rta\', \'broker\', \'insurer\', \'govt\')', name=op.f('ck_merchant_directory_kind')),
    sa.CheckConstraint('(key IS NULL) = (user_id IS NOT NULL)', name=op.f('ck_merchant_directory_key_is_system')),
    sa.ForeignKeyConstraint(['category_id'], ['categories.id'], name=op.f('fk_merchant_directory_category_id_categories')),
    sa.ForeignKeyConstraint(['user_id'], ['users.id'], name=op.f('fk_merchant_directory_user_id_users'), ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id', name=op.f('pk_merchant_directory')),
    sa.UniqueConstraint('key', name='uq_merchant_directory_key')
    )
    op.create_index('ix_merchant_directory_user_id_pattern', 'merchant_directory', ['user_id', 'pattern'], unique=False)
    op.create_table('payment_ids',
    sa.Column('id', sa.UUID(), nullable=False),
    sa.Column('user_id', sa.UUID(), nullable=False),
    sa.Column('account_id', sa.UUID(), nullable=True),
    sa.Column('kind', sa.String(length=16), nullable=False),
    sa.Column('value_enc', sa.LargeBinary(), nullable=False),
    sa.Column('value_hmac', sa.LargeBinary(), nullable=False),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.CheckConstraint('"kind" IN (\'upi\', \'card\', \'wallet\')', name=op.f('ck_payment_ids_kind')),
    sa.ForeignKeyConstraint(['user_id', 'account_id'], ['accounts.user_id', 'accounts.id'], name='fk_payment_ids_account_id_accounts'),
    sa.ForeignKeyConstraint(['user_id'], ['users.id'], name=op.f('fk_payment_ids_user_id_users'), ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id', name=op.f('pk_payment_ids'))
    )
    op.create_index('ix_payment_ids_user_id_account_id', 'payment_ids', ['user_id', 'account_id'], unique=False)
    op.create_index('uq_payment_ids_value', 'payment_ids', ['user_id', 'kind', 'value_hmac'], unique=True)
    op.create_table('recurring_series',
    sa.Column('id', sa.UUID(), nullable=False),
    sa.Column('user_id', sa.UUID(), nullable=False),
    sa.Column('counterparty_id', sa.UUID(), nullable=True),
    sa.Column('kind', sa.String(length=16), nullable=False),
    sa.Column('interval', sa.String(length=16), nullable=False),
    sa.Column('amount_typical_paise', sa.BigInteger(), nullable=False),
    sa.Column('amount_tolerance_pct', sa.Numeric(precision=5, scale=2), server_default='0', nullable=False),
    sa.Column('day_of_period', sa.Integer(), nullable=True),
    sa.Column('next_due_on', sa.Date(), nullable=True),
    sa.Column('last_seen_on', sa.Date(), nullable=True),
    sa.Column('active', sa.Boolean(), server_default=sa.text('true'), nullable=False),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.CheckConstraint('"interval" IN (\'weekly\', \'monthly\', \'quarterly\', \'yearly\')', name=op.f('ck_recurring_series_interval')),
    sa.CheckConstraint('"kind" IN (\'emi\', \'sip\', \'subscription\', \'rent\', \'bill\', \'insurance\', \'salary\', \'other\')', name=op.f('ck_recurring_series_kind')),
    sa.CheckConstraint('amount_tolerance_pct >= 0', name=op.f('ck_recurring_series_tolerance')),
    sa.CheckConstraint('amount_typical_paise > 0', name=op.f('ck_recurring_series_amount')),
    sa.CheckConstraint('day_of_period BETWEEN 1 AND 366', name=op.f('ck_recurring_series_day_of_period')),
    sa.ForeignKeyConstraint(['user_id', 'counterparty_id'], ['counterparties.user_id', 'counterparties.id'], name='fk_recurring_series_counterparty_id_counterparties'),
    sa.ForeignKeyConstraint(['user_id'], ['users.id'], name=op.f('fk_recurring_series_user_id_users'), ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id', name=op.f('pk_recurring_series')),
    sa.UniqueConstraint('user_id', 'id', name='uq_recurring_series_user_id_id')
    )
    op.create_index('ix_recurring_series_user_id_active_next_due_on', 'recurring_series', ['user_id', 'active', 'next_due_on'], unique=False)
    op.create_index('ix_recurring_series_user_id_counterparty_id', 'recurring_series', ['user_id', 'counterparty_id'], unique=False)
    op.create_table('transactions',
    sa.Column('id', sa.UUID(), nullable=False),
    sa.Column('user_id', sa.UUID(), nullable=False),
    sa.Column('account_id', sa.UUID(), nullable=True),
    sa.Column('occurred_at', sa.DateTime(timezone=True), nullable=False),
    sa.Column('amount_paise', sa.BigInteger(), nullable=False),
    sa.Column('direction', sa.String(length=8), nullable=False),
    sa.Column('mode', sa.String(length=16), nullable=False),
    sa.Column('counterparty_id', sa.UUID(), nullable=True),
    sa.Column('ref_no_hmac', sa.LargeBinary(), nullable=True),
    sa.Column('balance_after_paise', sa.BigInteger(), nullable=True),
    sa.Column('flow_type', sa.String(length=16), nullable=True),
    sa.Column('category_id', sa.UUID(), nullable=True),
    sa.Column('subcategory_id', sa.UUID(), nullable=True),
    sa.Column('confidence', sa.Numeric(precision=4, scale=3), nullable=True),
    sa.Column('rule_id', sa.String(length=64), nullable=True),
    sa.Column('label_source', sa.String(length=16), nullable=True),
    sa.Column('status', sa.String(length=16), nullable=False),
    sa.Column('recurring_id', sa.UUID(), nullable=True),
    sa.Column('notes_enc', sa.LargeBinary(), nullable=True),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.CheckConstraint("rule_id ~ '^[A-Za-z0-9._:-]{1,64}$'", name=op.f('ck_transactions_rule_id')),
    sa.CheckConstraint('"direction" IN (\'debit\', \'credit\')', name=op.f('ck_transactions_direction')),
    sa.CheckConstraint('"flow_type" IN (\'income\', \'spending\', \'emi\', \'investment\', \'transfer_person\', \'own_move\', \'refund\')', name=op.f('ck_transactions_flow_type')),
    sa.CheckConstraint('"label_source" IN (\'user\', \'ownership\', \'structural\', \'recurrence\', \'directory\', \'ml\', \'llm\')', name=op.f('ck_transactions_label_source')),
    sa.CheckConstraint('"mode" IN (\'upi\', \'imps\', \'neft\', \'rtgs\', \'nach\', \'ecs\', \'si\', \'pos\', \'ecom\', \'atm\', \'bill\', \'cheque\', \'internal\', \'other\')', name=op.f('ck_transactions_mode')),
    sa.CheckConstraint('"status" IN (\'parsed\', \'auto\', \'needs_review\', \'confirmed\', \'excluded\')', name=op.f('ck_transactions_status')),
    sa.CheckConstraint('(flow_type IS NULL AND category_id IS NULL AND subcategory_id IS NULL) OR (rule_id IS NOT NULL AND confidence IS NOT NULL AND label_source IS NOT NULL)', name=op.f('ck_transactions_provenance')),
    sa.CheckConstraint('amount_paise > 0', name=op.f('ck_transactions_amount')),
    sa.CheckConstraint('confidence BETWEEN 0 AND 1', name=op.f('ck_transactions_confidence')),
    sa.ForeignKeyConstraint(['category_id'], ['categories.id'], name=op.f('fk_transactions_category_id_categories')),
    sa.ForeignKeyConstraint(['subcategory_id'], ['categories.id'], name=op.f('fk_transactions_subcategory_id_categories')),
    sa.ForeignKeyConstraint(['user_id', 'account_id'], ['accounts.user_id', 'accounts.id'], name='fk_transactions_account_id_accounts'),
    sa.ForeignKeyConstraint(['user_id', 'counterparty_id'], ['counterparties.user_id', 'counterparties.id'], name='fk_transactions_counterparty_id_counterparties'),
    sa.ForeignKeyConstraint(['user_id', 'recurring_id'], ['recurring_series.user_id', 'recurring_series.id'], name='fk_transactions_recurring_id_recurring_series'),
    sa.ForeignKeyConstraint(['user_id'], ['users.id'], name=op.f('fk_transactions_user_id_users'), ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id', name=op.f('pk_transactions')),
    sa.UniqueConstraint('user_id', 'id', name='uq_transactions_user_id_id')
    )
    op.create_index('ix_transactions_dedup', 'transactions', ['user_id', 'account_id', 'amount_paise', 'direction', 'occurred_at'], unique=False)
    op.create_index('ix_transactions_review_amount', 'transactions', ['user_id', 'amount_paise'], unique=False, postgresql_where=sa.text("status = 'needs_review'"))
    op.create_index('ix_transactions_user_id_category_id', 'transactions', ['user_id', 'category_id', 'occurred_at'], unique=False)
    op.create_index('ix_transactions_user_id_counterparty_id', 'transactions', ['user_id', 'counterparty_id', 'occurred_at'], unique=False)
    op.create_index('ix_transactions_user_id_flow_type', 'transactions', ['user_id', 'flow_type', 'occurred_at'], unique=False)
    op.create_index('ix_transactions_user_id_occurred_at', 'transactions', ['user_id', 'occurred_at', 'id'], unique=False)
    op.create_index('ix_transactions_user_id_recurring_id', 'transactions', ['user_id', 'recurring_id'], unique=False)
    op.create_index('ix_transactions_user_id_ref_no_hmac', 'transactions', ['user_id', 'ref_no_hmac'], unique=False)
    op.create_index('ix_transactions_user_id_status', 'transactions', ['user_id', 'status', 'occurred_at'], unique=False)
    op.create_index('ix_transactions_user_id_subcategory_id', 'transactions', ['user_id', 'subcategory_id'], unique=False)
    op.create_table('investment_txns',
    sa.Column('id', sa.UUID(), nullable=False),
    sa.Column('user_id', sa.UUID(), nullable=False),
    sa.Column('instrument_id', sa.UUID(), nullable=False),
    sa.Column('date', sa.Date(), nullable=False),
    sa.Column('kind', sa.String(length=16), nullable=False),
    sa.Column('direction', sa.String(length=8), nullable=False),
    sa.Column('units', sa.Numeric(precision=18, scale=4), nullable=False),
    sa.Column('amount_paise', sa.BigInteger(), nullable=False),
    sa.Column('matched_transaction_id', sa.UUID(), nullable=True),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.CheckConstraint('"direction" IN (\'debit\', \'credit\')', name=op.f('ck_investment_txns_direction')),
    sa.CheckConstraint('"kind" IN (\'purchase\', \'sip\', \'redemption\', \'switch\', \'dividend\')', name=op.f('ck_investment_txns_kind')),
    sa.CheckConstraint('amount_paise > 0', name=op.f('ck_investment_txns_amount')),
    sa.CheckConstraint('units >= 0', name=op.f('ck_investment_txns_units')),
    sa.ForeignKeyConstraint(['instrument_id'], ['instruments.id'], name=op.f('fk_investment_txns_instrument_id_instruments')),
    sa.ForeignKeyConstraint(['user_id', 'matched_transaction_id'], ['transactions.user_id', 'transactions.id'], name='fk_investment_txns_matched_transaction_id_transactions'),
    sa.ForeignKeyConstraint(['user_id'], ['users.id'], name=op.f('fk_investment_txns_user_id_users'), ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id', name=op.f('pk_investment_txns'))
    )
    op.create_index('ix_investment_txns_user_id_instrument_id', 'investment_txns', ['user_id', 'instrument_id', 'date'], unique=False)
    op.create_index('ix_investment_txns_user_id_matched_transaction_id', 'investment_txns', ['user_id', 'matched_transaction_id'], unique=False)
    op.create_table('transaction_sources',
    sa.Column('id', sa.UUID(), nullable=False),
    sa.Column('user_id', sa.UUID(), nullable=False),
    sa.Column('transaction_id', sa.UUID(), nullable=False),
    sa.Column('raw_event_id', sa.UUID(), nullable=False),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.ForeignKeyConstraint(['user_id', 'raw_event_id'], ['raw_events.user_id', 'raw_events.id'], name='fk_transaction_sources_raw_event_id_raw_events', ondelete='CASCADE'),
    sa.ForeignKeyConstraint(['user_id', 'transaction_id'], ['transactions.user_id', 'transactions.id'], name='fk_transaction_sources_transaction_id_transactions', ondelete='CASCADE'),
    sa.ForeignKeyConstraint(['user_id'], ['users.id'], name=op.f('fk_transaction_sources_user_id_users'), ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id', name=op.f('pk_transaction_sources')),
    sa.UniqueConstraint('transaction_id', 'raw_event_id', name='uq_transaction_sources_transaction_id')
    )
    op.create_index('ix_transaction_sources_user_id_raw_event_id', 'transaction_sources', ['user_id', 'raw_event_id'], unique=False)
    op.create_index('ix_transaction_sources_user_id_transaction_id', 'transaction_sources', ['user_id', 'transaction_id'], unique=False)
    _owner_triggers()


def downgrade() -> None:
    # Indexes and triggers go with their table.
    op.drop_table("transaction_sources")
    op.drop_table("investment_txns")
    op.drop_table("transactions")
    op.drop_table("recurring_series")
    op.drop_table("payment_ids")
    op.drop_table("merchant_directory")
    op.drop_table("loans")
    op.drop_table("holdings")
    op.drop_table("uploads")
    op.drop_table("settings")
    op.drop_table("rules")
    op.drop_table("raw_events")
    op.drop_table("push_subscriptions")
    op.drop_table("other_assets")
    op.drop_table("llm_usage")
    op.drop_table("instruments")
    op.drop_table("counterparties")
    op.drop_table("chat_messages")
    op.drop_table("categories")
    op.drop_table("alerts")
    op.drop_table("accounts")
    op.execute("DROP FUNCTION require_same_owner()")
    op.execute("DROP FUNCTION owner_is_fixed()")
