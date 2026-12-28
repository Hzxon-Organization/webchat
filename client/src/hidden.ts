// Characters that draw nothing or turn the reading direction. An emoji needs some of them, so a whole one stays.
const HIDDEN = /([#*\d]\uFE0F\u20E3|\p{Extended_Pictographic}[\uFE0F\p{Emoji_Modifier}]?(?:\u200D\p{Extended_Pictographic}[\uFE0F\p{Emoji_Modifier}]?)*)|(?![\t\n]|\r\n)[\p{C}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/gu;

export const showHidden = (text: string) =>
  text.replace(HIDDEN, (char, emoji?: string) => emoji ?? `[U+${char.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}]`);
