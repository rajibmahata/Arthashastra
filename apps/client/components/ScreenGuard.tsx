import { Component, type ReactNode } from "react";
import { Platform, View } from "react-native";
import { ErrorState } from "./Surfaces";

/** A screen whose code did not arrive: no connection, or a new version was put online since the page was opened. */
const isMissingCode = (e: Error): boolean => e.name === "AsyncRequireError" || /loading module|dynamically imported/i.test(e.message);

interface Props {
  /** Where the person is. Moving somewhere else clears the error. */
  place: string;
  children: ReactNode;
}

/** A screen that breaks shows a way out instead of an empty page. The session stays open. */
export class ScreenGuard extends Component<Props, { error: Error | null }> {
  override state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error): { error: Error } {
    return { error };
  }

  override componentDidUpdate(before: Props): void {
    if (this.state.error && before.place !== this.props.place) this.setState({ error: null });
  }

  override render(): ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;
    const missing = Platform.OS === "web" && isMissingCode(error);
    return (
      <View className="flex-1 justify-center bg-background p-4">
        <ErrorState
          title="This screen could not open"
          text={missing ? "Check your connection, then try again. You may have to unlock the app again." : "Your data is safe. Try again."}
          onRetry={() => (missing ? window.location.reload() : this.setState({ error: null }))}
        />
      </View>
    );
  }
}
