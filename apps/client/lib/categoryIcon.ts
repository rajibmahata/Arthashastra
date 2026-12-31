import type { IconName } from "../components/Icon";
import type { TileTone } from "../components/ScreenParts";

export interface CategoryLook {
  icon: IconName;
  tone: TileTone;
}

const RULES: { match: RegExp; look: CategoryLook }[] = [
  { match: /credit card bill/i, look: { icon: "credit_card", tone: "alert" } },
  { match: /food|dining|restaurant|swiggy|zomato|eat/i, look: { icon: "restaurant", tone: "warning" } },
  { match: /grocer|supermarket|vegetable/i, look: { icon: "shopping_cart", tone: "warning" } },
  { match: /transport|fuel|cab|petrol|travel|flight|train/i, look: { icon: "directions_car", tone: "teal" } },
  { match: /health|medic|pharma|doctor/i, look: { icon: "ecg_heart", tone: "alert" } },
  { match: /education|school|tuition/i, look: { icon: "school", tone: "teal" } },
  { match: /entertain|movie|cinema/i, look: { icon: "movie", tone: "brown" } },
  { match: /gift|donation/i, look: { icon: "redeem", tone: "alert" } },
  { match: /self transfer|own account|top.?up/i, look: { icon: "swap_horiz", tone: "neutral" } },
  { match: /family|friend|person\b|lending/i, look: { icon: "person", tone: "neutral" } },
  { match: /^cash$|cash in hand/i, look: { icon: "wallet", tone: "neutral" } },
  { match: /shop|fashion|cloth|apparel/i, look: { icon: "shopping_bag", tone: "alert" } },
  { match: /rent|emi|loan|mortgage|housing/i, look: { icon: "real_estate_agent", tone: "teal" } },
  { match: /electric|bill|utilit|water|gas|recharge|broadband|phone/i, look: { icon: "bolt", tone: "warning" } },
  { match: /subscri|ott|stream|music/i, look: { icon: "subscriptions", tone: "alert" } },
  { match: /invest|mutual|sip|stock|fund|ppf|epf|nps|pli\b|postal life|fd\b/i, look: { icon: "savings", tone: "success" } },
  { match: /salary|income|refund|interest|dividend|credit/i, look: { icon: "payments", tone: "success" } },
  { match: /card/i, look: { icon: "credit_card", tone: "alert" } },
  { match: /needs a label|not labelled|unknown/i, look: { icon: "help", tone: "neutral" } },
];

/** The icon and tile colour for a category name, so the same kind of spend looks the same everywhere. */
export function categoryLook(label: string, credit = false): CategoryLook {
  const hit = RULES.find((r) => r.match.test(label));
  if (hit) return hit.look;
  return credit ? { icon: "payments", tone: "success" } : { icon: "receipt_long", tone: "neutral" };
}
