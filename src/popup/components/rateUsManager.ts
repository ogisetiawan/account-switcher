import { STORAGE_KEYS } from "@shared/constants/storageKeys";

export const CHROME_WEB_STORE_URL =
  "https://chromewebstore.google.com/detail/account-switcher/lbfnppdlkmbhiallnmpalgcfaifpigmm";

const SWITCH_THRESHOLD = 5;

export class RateUsManager {
  private switchCount = 0;
  private rateUsClicked = false;

  async initialize(): Promise<void> {
    const data = await this.readStorage();
    const storedCount = data[STORAGE_KEYS.SWITCH_COUNT];
    this.switchCount = typeof storedCount === "number" && Number.isFinite(storedCount) ? storedCount : 0;
    this.rateUsClicked = data[STORAGE_KEYS.RATE_US_CLICKED] === true;
  }

  shouldShow(): boolean {
    return !this.isFirefox() && this.switchCount >= SWITCH_THRESHOLD && !this.rateUsClicked;
  }

  getStoreUrl(): string {
    return CHROME_WEB_STORE_URL;
  }

  async recordSuccessfulSwitch(): Promise<void> {
    this.switchCount += 1;
    await this.writeStorage();
  }

  async markClicked(): Promise<void> {
    this.rateUsClicked = true;
    await this.writeStorage();
  }

  private isFirefox(): boolean {
    return /firefox/i.test(navigator.userAgent);
  }

  private isExtensionEnvironment(): boolean {
    return typeof chrome !== "undefined" && typeof chrome.storage?.local !== "undefined";
  }

  private async readStorage(): Promise<Record<string, unknown>> {
    try {
      if (this.isExtensionEnvironment()) {
        return await chrome.storage.local.get([STORAGE_KEYS.SWITCH_COUNT, STORAGE_KEYS.RATE_US_CLICKED]);
      }

      const switchCount = localStorage.getItem(STORAGE_KEYS.SWITCH_COUNT);
      const rateUsClicked = localStorage.getItem(STORAGE_KEYS.RATE_US_CLICKED);
      return {
        [STORAGE_KEYS.SWITCH_COUNT]: switchCount ? Number(switchCount) : 0,
        [STORAGE_KEYS.RATE_US_CLICKED]: rateUsClicked === "true",
      };
    } catch (error) {
      console.error("Failed to load rate-us state:", error);
      return {};
    }
  }

  private async writeStorage(): Promise<void> {
    const payload = {
      [STORAGE_KEYS.SWITCH_COUNT]: this.switchCount,
      [STORAGE_KEYS.RATE_US_CLICKED]: this.rateUsClicked,
    };

    try {
      if (this.isExtensionEnvironment()) {
        await chrome.storage.local.set(payload);
        return;
      }

      localStorage.setItem(STORAGE_KEYS.SWITCH_COUNT, String(this.switchCount));
      localStorage.setItem(STORAGE_KEYS.RATE_US_CLICKED, String(this.rateUsClicked));
    } catch (error) {
      console.error("Failed to save rate-us state:", error);
    }
  }
}