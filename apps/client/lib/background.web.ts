/** The web app has no reliable background: alerts are checked when it opens (docs/05). */
export const backgroundSupported = false;
export const foreground = { active: false };
export const backgroundEnabled = async (): Promise<boolean> => false;
export const enableBackground = async (): Promise<boolean> => false;
export const disableBackground = async (): Promise<void> => {};
