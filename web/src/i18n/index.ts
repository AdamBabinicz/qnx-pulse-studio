import en from "./en.json";
import pl from "./pl.json";
import type { LocaleCode } from "@/types/qnx";

export type Dictionary = typeof en;

const dictionaries: Record<LocaleCode, Dictionary> = {
  en,
  pl,
};

export const SUPPORTED_LOCALES: ReadonlyArray<{
  code: LocaleCode;
  label: string;
}> = [
  { code: "en", label: "EN" },
  { code: "pl", label: "PL" },
];

export function getDictionary(locale: LocaleCode): Dictionary {
  return dictionaries[locale] ?? dictionaries.en;
}
