// A class such as "flex-1" must not drop the default colour (black on dark was unreadable); only a colour class replaces it.
const SETS_COLOUR = /(^|\s)text-(?!center|left|right|justify|start|end|xs|sm|base|lg|xl|\d|wrap|nowrap|ellipsis|clip)/;
export const textClass = (className?: string): string => (className === undefined ? "text-on-surface" : SETS_COLOUR.test(className) ? className : `${className} text-on-surface`);
