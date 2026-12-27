import { STORAGE_KEYS } from "@shared/constants/storageKeys";
import { en } from "./messages/en";
import { es } from "./messages/es";
import { id } from "./messages/id";
import { pt_BR } from "./messages/pt_BR";
import { ru } from "./messages/ru";
import { zh_CN } from "./messages/zh_CN";
import {
  HTML_LANG,
  Locale,
  LOCALE_LABELS,
  MessageKey,
  Messages,
  SUPPORTED_LOCALES,
  TranslateVars,
} from "./types";

const CATALOG: Record<Locale, Messages> = {
  en,
  id,
  zh_CN,
  ru,
  es,
  pt_BR,
};

const ERROR_KEYS: Record<string, MessageKey> = {
  "An unexpected error occurred": "unexpectedError",
  "Unable to get current tab URL": "unableToGetTabUrl",
  "Session not found": "sessionNotFound",
  "Failed to save storage data": "failedSaveStorage",
  "Invalid backup: expected a JSON object": "invalidBackupObject",
  "Invalid or unsupported Account Switcher backup": "invalidBackup",
  "Invalid backup export date": "invalidBackupDate",
  "Invalid backup website list": "invalidBackupWebsites",
  "Backup contains too many sessions": "backupTooManySessions",
  "No active tab found": "noActiveTab",
  "Failed to get current tab": "failedGetTab",
  "Failed to open a tab for the session domain": "failedOpenTab",
  "Message timeout - no response received": "messageTimeout",
  "Runtime error occurred": "runtimeError",
  "No response received from background script": "noBackgroundResponse",
  "Failed to send message": "failedSendMessage",
  "Failed to get storage data": "failedGetStorage",
};

type PluralBase = "sessionCount" | "hoursAgo" | "daysAgo";
type PluralForm = "one" | "few" | "many" | "other";

export class I18nManager {
  private locale: Locale = "en";
  private messages: Messages = en;

  async initialize(): Promise<Locale> {
    const stored = await this.loadStoredLocale();
    this.applyLocale(stored ?? this.detectBrowserLocale());
    return this.locale;
  }

  async setLocale(locale: Locale): Promise<void> {
    this.applyLocale(locale);

    if (this.isExtensionEnvironment()) {
      await chrome.storage.local.set({ [STORAGE_KEYS.LANGUAGE]: locale });
      return;
    }

    localStorage.setItem(STORAGE_KEYS.LANGUAGE, locale);
  }

  getLocale(): Locale {
    return this.locale;
  }

  isLocale(value: unknown): value is Locale {
    return typeof value === "string" && (SUPPORTED_LOCALES as readonly string[]).includes(value);
  }

  private applyLocale(locale: Locale): void {
    this.locale = locale;
    this.messages = CATALOG[locale];
    document.documentElement.lang = HTML_LANG[locale];
  }

  private async loadStoredLocale(): Promise<Locale | null> {
    try {
      const value = this.isExtensionEnvironment()
        ? (await chrome.storage.local.get(STORAGE_KEYS.LANGUAGE))[STORAGE_KEYS.LANGUAGE]
        : localStorage.getItem(STORAGE_KEYS.LANGUAGE);

      return this.isLocale(value) ? value : null;
    } catch (error) {
      console.error("Failed to load language preference:", error);
      return null;
    }
  }

  private detectBrowserLocale(): Locale {
    const uiLanguage =
      typeof chrome !== "undefined" && typeof chrome.i18n?.getUILanguage === "function"
        ? chrome.i18n.getUILanguage()
        : "";
    const candidates = [uiLanguage, navigator.language, ...(navigator.languages ?? [])].filter(Boolean);

    for (const candidate of candidates) {
      const matched = this.matchLocale(candidate);
      if (matched) {
        return matched;
      }
    }

    return "en";
  }

  private matchLocale(value: string): Locale | null {
    const normalized = value.trim().replace("-", "_");
    const lower = normalized.toLowerCase();

    if (lower === "zh" || lower.startsWith("zh_cn") || lower.startsWith("zh_hans") || lower === "zh_sg") {
      return "zh_CN";
    }
    if (lower === "pt" || lower.startsWith("pt_")) {
      return "pt_BR";
    }
    if (lower === "id" || lower === "in" || lower.startsWith("id_") || lower.startsWith("in_")) {
      return "id";
    }
    if (lower === "es" || lower.startsWith("es_")) {
      return "es";
    }
    if (lower === "ru" || lower.startsWith("ru_")) {
      return "ru";
    }
    if (lower === "en" || lower.startsWith("en_")) {
      return "en";
    }

    return this.isLocale(normalized) ? normalized : null;
  }

  private isExtensionEnvironment(): boolean {
    return typeof chrome !== "undefined" && typeof chrome.storage?.local !== "undefined";
  }

  translate(key: MessageKey, vars?: TranslateVars): string {
    return interpolate(this.messages[key] ?? en[key] ?? key, vars);
  }

  plural(base: PluralBase, count: number): string {
    const form = pluralForm(this.locale, count);
    const key = `${base}_${form}` as MessageKey;
    const fallback = `${base}_other` as MessageKey;
    return this.translate(this.messages[key] ? key : fallback, { count });
  }
}

const i18n = new I18nManager();

export function t(key: MessageKey, vars?: TranslateVars): string {
  return i18n.translate(key, vars);
}

export function tPlural(base: PluralBase, count: number): string {
  return i18n.plural(base, count);
}

export function getI18n(): I18nManager {
  return i18n;
}

export function applyStaticTranslations(root: ParentNode = document): void {
  root.querySelectorAll<HTMLElement>("[data-i18n]").forEach((element) => {
    const key = element.dataset.i18n;
    if (isMessageKey(key)) {
      element.textContent = t(key);
    }
  });

  root.querySelectorAll<HTMLElement>("[data-i18n-title]").forEach((element) => {
    const key = element.dataset.i18nTitle;
    if (isMessageKey(key)) {
      element.title = t(key);
    }
  });

  root.querySelectorAll<HTMLElement>("[data-i18n-aria]").forEach((element) => {
    const key = element.dataset.i18nAria;
    if (isMessageKey(key)) {
      element.setAttribute("aria-label", t(key));
    }
  });

  root.querySelectorAll<HTMLElement>("[data-i18n-placeholder]").forEach((element) => {
    const key = element.dataset.i18nPlaceholder;
    if (isMessageKey(key) && (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement)) {
      element.placeholder = t(key);
    }
  });

  root.querySelectorAll<HTMLElement>("[data-i18n-alt]").forEach((element) => {
    const key = element.dataset.i18nAlt;
    if (isMessageKey(key) && element instanceof HTMLImageElement) {
      element.alt = t(key);
    }
  });
}

export function translateError(message: string): string {
  const mapped = ERROR_KEYS[message];
  if (mapped) {
    return t(mapped);
  }

  const invalidWebsite = message.match(/^Invalid website at index (\d+)$/);
  if (invalidWebsite) {
    return t("invalidWebsite", { index: invalidWebsite[1] });
  }

  const invalidSessionList = message.match(/^Invalid session list for (.+)$/);
  if (invalidSessionList) {
    return t("invalidSessionList", { domain: invalidSessionList[1] });
  }

  const missingActive = message.match(/^Active session is missing for (.+)$/);
  if (missingActive) {
    return t("missingActiveSession", { domain: missingActive[1] });
  }

  const invalidSession = message.match(/^Invalid session (\d+) for (.+)$/);
  if (invalidSession) {
    return t("invalidSession", { index: invalidSession[1], domain: invalidSession[2] });
  }

  const invalidCookies = message.match(/^Invalid cookies in session (\d+) for (.+)$/);
  if (invalidCookies) {
    return t("invalidSessionCookies", { index: invalidCookies[1], domain: invalidCookies[2] });
  }

  const invalidCookie = message.match(/^Invalid cookie (\d+) in session (\d+)$/);
  if (invalidCookie) {
    return t("invalidCookie", { cookie: invalidCookie[1], session: invalidCookie[2] });
  }

  const invalidField = message.match(/^Invalid (.+)$/);
  if (invalidField) {
    return t("invalidField", { label: invalidField[1] });
  }

  return message;
}

export function themeLabel(mode: "light" | "dark" | "system"): string {
  if (mode === "light") return t("themeLight");
  if (mode === "dark") return t("themeDark");
  return t("themeSystem");
}

export { LOCALE_LABELS, SUPPORTED_LOCALES };
export type { Locale, MessageKey };

function interpolate(template: string, vars?: TranslateVars): string {
  if (!vars) {
    return template;
  }

  return template.replace(/\{(\w+)\}/g, (_, name: string) =>
    vars[name] === undefined ? `{${name}}` : String(vars[name])
  );
}

function pluralForm(locale: Locale, count: number): PluralForm {
  const abs = Math.abs(count);

  if (locale === "ru") {
    const mod10 = abs % 10;
    const mod100 = abs % 100;
    if (mod10 === 1 && mod100 !== 11) return "one";
    if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return "few";
    return "many";
  }

  return abs === 1 ? "one" : "other";
}

function isMessageKey(value: string | undefined): value is MessageKey {
  return typeof value === "string" && value in en;
}
