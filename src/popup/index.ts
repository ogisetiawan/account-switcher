import { SessionData } from "@shared/types";
import { handleError } from "@shared/utils/errorHandling";
import { RateUsManager } from "./components/rateUsManager";
import { ThemeManager, ThemeMode } from "./components/themeManager";
import { ToastManager } from "./components/toastManager";
import {
  applyStaticTranslations,
  getI18n,
  LOCALE_LABELS,
  t,
  themeLabel,
  tPlural,
  translateError,
} from "./i18n";
import { PopupService } from "./services/popup.service";
import { escapeHtml, getElementByIdSafe, querySelector } from "./utils/dom";

type Page = "main" | "detail";

interface DomainEntry {
  domain: string;
  count: number;
  activeId?: string;
}

class PopupController {
  private static readonly FAVICON_FALLBACK = "../assets/img/account-switcher.png";

  private themeManager = new ThemeManager();
  private i18n = getI18n();
  private rateUsManager = new RateUsManager();
  private popupService = new PopupService();
  private isExtensionEnvironment = false;
  private initialized = false;
  private selectedDomain = "";
  private renameSessionId = "";
  private deleteSessionId = "";
  private deleteTargetDomain = "";
  private deleteAllWebsites = false;
  private searchQuery = "";

  private mainPage = getElementByIdSafe("main-page");
  private detailPage = getElementByIdSafe("detail-page");
  private siteGrid = querySelector<HTMLElement>(".site-grid");
  private searchInput = getElementByIdSafe<HTMLInputElement>("website-search");

  private detailSiteIcon = getElementByIdSafe<HTMLImageElement>("detail-site-icon");
  private detailSiteName = getElementByIdSafe("detail-site-name");
  private detailSiteTitle = getElementByIdSafe("detail-site-title");
  private sessionCount = getElementByIdSafe("session-count");
  private sessionsList = getElementByIdSafe("sessions-list");

  private loadingOverlay = getElementByIdSafe("loading-overlay");
  private loadingText = querySelector<HTMLElement>(".overlay__text");

  private saveModal = getElementByIdSafe("saveModal");
  private websiteUrlInput = getElementByIdSafe<HTMLInputElement>("websiteUrl");
  private sessionNameInput = getElementByIdSafe<HTMLInputElement>("sessionName");
  private sessionNameError = getElementByIdSafe("sessionNameError");

  private renameModal = getElementByIdSafe("renameModal");
  private renameInput = getElementByIdSafe<HTMLInputElement>("renameSessionName");
  private renameError = getElementByIdSafe("renameNameError");

  private deleteModal = getElementByIdSafe("deleteModal");
  private deleteConfirmationField = getElementByIdSafe("deleteConfirmationField");
  private deleteConfirmationInput = getElementByIdSafe<HTMLInputElement>("deleteConfirmationInput");
  private confirmDeleteBtn = getElementByIdSafe<HTMLButtonElement>("confirmDeleteModal");

  private toastManager: ToastManager;
  private helpMenuBtn = getElementByIdSafe("help-menu-btn");
  private helpMenu = getElementByIdSafe("help-menu");
  private settingsMenuBtn = getElementByIdSafe("settings-menu-btn");
  private settingsMenu = getElementByIdSafe("settings-menu");
  private importJsonInput = getElementByIdSafe<HTMLInputElement>("import-json-input");
  private rateUsBtn = getElementByIdSafe("rate-us-btn");

  private static readonly MAX_IMPORT_FILE_SIZE = 25 * 1024 * 1024;
  private static readonly DELETE_ALL_CONFIRMATION = "DELETE ALL";

  private static readonly HELP_URLS: Record<string, string> = {
    "getting-started": "https://ogisetiawan.github.io/account-switcher/#how-it-works",
    faq: "https://ogisetiawan.github.io/account-switcher/#faq",
    changelog: "https://ogisetiawan.github.io/account-switcher/#changelog",
    privacy: "https://ogisetiawan.github.io/account-switcher/privacy-policy.html",
  };

  constructor() {
    this.isExtensionEnvironment =
      typeof chrome !== "undefined" && typeof chrome.runtime !== "undefined" && typeof chrome.tabs !== "undefined";

    this.toastManager = new ToastManager();
    this.setupEventListeners();
  }

  async initialize(): Promise<void> {
    try {
      this.hideAllModals();
      await this.i18n.initialize();
      applyStaticTranslations();
      this.updateLanguageMenu();
      await this.themeManager.initialize();
      await this.rateUsManager.initialize();
      this.updateRateUsVisibility();
      this.updateThemeMenu();
      await this.withLoading(t("loadingSessions"), async () => {
        await this.popupService.initialize();
      });
      this.renderGrid();
      this.applyLanding();
    } catch (error) {
      console.error("PopupController initialization error:", error);
      this.showToast(translateError(handleError(error, "PopupController.initialize")));
      this.renderGrid();
      this.applyLanding();
    }
  }

  private applyLanding(): void {
    const state = this.popupService.getState();

    // On first open, jump straight to the detail page when the current
    // website already has saved sessions; otherwise show the grid.
    if (!this.initialized) {
      this.initialized = true;
      const hasSessions =
        !!state.currentDomain && state.sessions.some((session) => session.domain === state.currentDomain);
      if (hasSessions) {
        this.navigateToDetail(state.currentDomain);
        return;
      }
      this.showPage("main");
      return;
    }

    // On later refreshes (tab changes), keep the current view in sync.
    if (!this.detailPage.classList.contains("hidden") && this.selectedDomain) {
      this.renderDetail();
    } else {
      this.showPage("main");
    }
  }

  getServiceInstance(): PopupService {
    return this.popupService;
  }

  private setupEventListeners(): void {
    document.addEventListener("click", (event) => this.handleClick(event));

    this.searchInput.addEventListener("input", () => {
      this.searchQuery = this.searchInput.value.trim().toLowerCase();
      this.renderGrid();
    });

    getElementByIdSafe("closeSaveModal").addEventListener("click", () => this.hide(this.saveModal));
    getElementByIdSafe("cancelSaveModal").addEventListener("click", () => this.hide(this.saveModal));
    getElementByIdSafe("saveSaveModal").addEventListener("click", () => this.handleConfirmSave());
    this.sessionNameInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        this.handleConfirmSave();
      }
    });

    getElementByIdSafe("closeRenameModal").addEventListener("click", () => this.hide(this.renameModal));
    getElementByIdSafe("cancelRenameModal").addEventListener("click", () => this.hide(this.renameModal));
    getElementByIdSafe("confirmRenameModal").addEventListener("click", () => this.handleConfirmRename());
    this.renameInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        this.handleConfirmRename();
      }
    });

    getElementByIdSafe("closeDeleteModal").addEventListener("click", () => this.hide(this.deleteModal));
    getElementByIdSafe("cancelDeleteModal").addEventListener("click", () => this.hide(this.deleteModal));
    this.confirmDeleteBtn.addEventListener("click", () => this.handleConfirmDelete());
    this.deleteConfirmationInput.addEventListener("input", () => this.updateDeleteConfirmation());
    this.deleteConfirmationInput.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !this.confirmDeleteBtn.disabled) {
        event.preventDefault();
        this.handleConfirmDelete();
      }
    });
    this.importJsonInput.addEventListener("change", () => this.handleImportFile());

    // When modal closes, reset deletion targets.
    this.deleteModal.addEventListener("transitionend", () => {
      if (this.deleteModal.classList.contains("hidden")) {
        this.deleteTargetDomain = "";
        this.deleteAllWebsites = false;
        this.configureDeleteConfirmation(false);
      }
    });

    [this.saveModal, this.renameModal, this.deleteModal].forEach((modal) => {
      modal.addEventListener("click", (e) => {
        if (e.target === modal) this.hide(modal);
      });
    });

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        this.hideAllModals();
        this.closeHelpMenu();
        this.closeSettingsMenu();
      }
    });

    document.addEventListener("click", (event) => {
      const target = event.target as HTMLElement;
      if (!target.closest(".help-menu")) {
        this.closeHelpMenu();
      }
      if (!target.closest(".settings-menu")) {
        this.closeSettingsMenu();
      }
    });
  }

  private handleClick(event: Event): void {
    const target = event.target as HTMLElement;
    const actionEl = target.closest<HTMLElement>("[data-action]");

    if (actionEl) {
      const { action, sessionId } = actionEl.dataset;
      switch (action) {
        case "add-session":
          this.handleCreateNewSession();
          return;
        case "save-session":
          this.openSaveModal();
          return;
        case "back-to-main":
          this.showPage("main");
          return;
        case "switch-session":
          if (sessionId) this.handleSwitch(sessionId);
          return;
        case "edit-session":
          if (sessionId) this.openRenameModal(sessionId);
          return;
        case "delete-session":
          if (sessionId) this.openDeleteModal(sessionId);
          return;
        case "delete-domain":
          this.handleDeleteDomain(actionEl.dataset.site ?? "");
          return;
        case "toggle-help":
          this.toggleHelpMenu();
          return;
        case "toggle-settings":
          this.toggleSettingsMenu();
          return;
        case "set-theme":
          this.handleThemeChange(actionEl.dataset.theme);
          return;
        case "set-language":
          void this.handleLanguageChange(actionEl.dataset.locale);
          return;
        case "import-json":
          this.openImportPicker();
          return;
        case "export-json":
          this.exportJson();
          return;
        case "delete-all-websites":
          this.openDeleteAllWebsitesModal();
          return;
        case "open-help":
          event.preventDefault();
          this.openHelpLink(actionEl.dataset.help ?? "", (actionEl as HTMLAnchorElement).href);
          return;
        case "rate-us":
          void this.handleRateUs();
          return;
      }
    }

    const siteEl = target.closest<HTMLElement>("[data-site]");
    if (siteEl?.dataset.site) {
      this.navigateToDetail(siteEl.dataset.site);
    }
  }

  private toggleHelpMenu(): void {
    const isOpen = !this.helpMenu.classList.contains("hidden");
    if (isOpen) {
      this.closeHelpMenu();
      return;
    }

    this.closeSettingsMenu();
    this.helpMenu.classList.remove("hidden");
    this.helpMenuBtn.setAttribute("aria-expanded", "true");
    this.helpMenuBtn.closest(".help-menu")?.classList.add("is-open");
  }

  private closeHelpMenu(): void {
    this.helpMenu.classList.add("hidden");
    this.helpMenuBtn.setAttribute("aria-expanded", "false");
    this.helpMenuBtn.closest(".help-menu")?.classList.remove("is-open");
  }

  private toggleSettingsMenu(): void {
    const isOpen = !this.settingsMenu.classList.contains("hidden");
    if (isOpen) {
      this.closeSettingsMenu();
      return;
    }

    this.closeHelpMenu();
    this.settingsMenu.classList.remove("hidden");
    this.settingsMenuBtn.setAttribute("aria-expanded", "true");
    this.settingsMenuBtn.closest(".settings-menu")?.classList.add("is-open");
  }

  private async handleThemeChange(value: string | undefined): Promise<void> {
    if (!this.isThemeMode(value)) {
      return;
    }

    try {
      await this.themeManager.setMode(value);
      this.updateThemeMenu();
      this.closeSettingsMenu();
      this.showToast(t("themeSetTo", { theme: themeLabel(value) }));
    } catch (error) {
      console.error("Set theme error:", error);
      this.showToast(t("themeSaveFailed"));
    }
  }

  private async handleLanguageChange(value: string | undefined): Promise<void> {
    if (!this.i18n.isLocale(value)) {
      return;
    }

    try {
      await this.i18n.setLocale(value);
      applyStaticTranslations();
      this.updateLanguageMenu();
      this.refreshAfterChange();
      this.showToast(t("languageSetTo", { language: LOCALE_LABELS[value] }));
    } catch (error) {
      console.error("Set language error:", error);
      this.showToast(t("languageSaveFailed"));
    }
  }

  private updateThemeMenu(): void {
    const currentMode = this.themeManager.getMode();
    this.settingsMenu.querySelectorAll<HTMLElement>("[data-theme]").forEach((item) => {
      item.setAttribute("aria-checked", String(item.dataset.theme === currentMode));
    });
  }

  private updateLanguageMenu(): void {
    const currentLocale = this.i18n.getLocale();
    this.settingsMenu.querySelectorAll<HTMLElement>("[data-locale]").forEach((item) => {
      item.setAttribute("aria-checked", String(item.dataset.locale === currentLocale));
    });
  }

  private isThemeMode(value: string | undefined): value is ThemeMode {
    return value === "light" || value === "dark" || value === "system";
  }

  private closeSettingsMenu(): void {
    this.settingsMenu.classList.add("hidden");
    this.settingsMenuBtn.setAttribute("aria-expanded", "false");
    this.settingsMenuBtn.closest(".settings-menu")?.classList.remove("is-open");
  }

  private openImportPicker(): void {
    this.closeSettingsMenu();
    this.importJsonInput.value = "";
    this.importJsonInput.click();
  }

  private async handleImportFile(): Promise<void> {
    const file = this.importJsonInput.files?.[0];
    if (!file) {
      return;
    }

    if (file.size > PopupController.MAX_IMPORT_FILE_SIZE) {
      this.showToast(t("importTooLarge"));
      return;
    }

    try {
      const result = await this.withLoading(t("importingSessions"), async () => {
        const text = await file.text();
        const parsed: unknown = JSON.parse(text);
        return this.popupService.importBackup(parsed);
      });

      this.refreshAfterChange();
      if (result.importedSessions === 0) {
        this.showToast(t("importNothing", { count: result.skippedSessions }));
        return;
      }

      this.showToast(
        t("importSuccess", { sessions: result.importedSessions, websites: result.importedWebsites })
      );
    } catch (error) {
      console.error("Import backup error:", error);
      this.showToast(translateError(handleError(error, "import backup")));
    } finally {
      this.importJsonInput.value = "";
    }
  }

  private exportJson(): void {
    this.closeSettingsMenu();

    try {
      const backup = this.popupService.createBackup();
      const blob = new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const date = new Date().toISOString().slice(0, 10);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `account-switcher-backup-${date}.json`;
      anchor.style.display = "none";
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      this.showToast(t("exportSuccess", { count: backup.websites.length }));
    } catch (error) {
      console.error("Export backup error:", error);
      this.showToast(translateError(handleError(error, "export backup")));
    }
  }

  private openDeleteAllWebsitesModal(): void {
    this.closeSettingsMenu();

    const state = this.popupService.getState();
    if (state.sessions.length === 0) {
      this.showToast(t("noDataToDelete"));
      return;
    }

    const websiteCount = new Set(state.sessions.map((session) => session.domain)).size;
    const modalTitle = getElementByIdSafe("deleteModalTitle");
    const modalMessage = getElementByIdSafe("deleteModalMessage");
    const confirmBtn = getElementByIdSafe("confirmDeleteModal");

    this.deleteTargetDomain = "";
    this.deleteSessionId = "";
    this.deleteAllWebsites = true;
    modalTitle.textContent = t("deleteAllTitle");
    modalMessage.textContent = t("deleteAllMessage", {
      websites: websiteCount,
      sessions: state.sessions.length,
    });
    confirmBtn.querySelector("span:last-child")!.textContent = t("deleteEverything");
    this.configureDeleteConfirmation(true);
    this.show(this.deleteModal);
    this.deleteConfirmationInput.focus();
  }

  private configureDeleteConfirmation(required: boolean): void {
    this.deleteConfirmationInput.value = "";
    this.deleteConfirmationField.classList.toggle("hidden", !required);
    this.confirmDeleteBtn.disabled = required;
  }

  private updateDeleteConfirmation(): void {
    this.confirmDeleteBtn.disabled =
      this.deleteConfirmationInput.value !== PopupController.DELETE_ALL_CONFIRMATION;
  }

  private async openHelpLink(helpKey: string, fallbackHref: string): Promise<void> {
    const url = PopupController.HELP_URLS[helpKey] || fallbackHref;
    this.closeHelpMenu();

    try {
      if (this.isExtensionEnvironment && typeof chrome.tabs?.create === "function") {
        await chrome.tabs.create({ url });
        return;
      }

      window.open(url, "_blank", "noopener,noreferrer");
    } catch (error) {
      console.error("Open help link error:", error);
      this.showToast(t("unableToOpenHelp"));
    }
  }

  private showPage(page: Page): void {
    if (page === "main") {
      this.mainPage.classList.remove("hidden");
      this.detailPage.classList.add("hidden");
    } else {
      this.mainPage.classList.add("hidden");
      this.detailPage.classList.remove("hidden");
    }
  }

  private getDomainEntries(): DomainEntry[] {
    const state = this.popupService.getState();
    const counts = new Map<string, number>();

    for (const session of state.sessions) {
      counts.set(session.domain, (counts.get(session.domain) ?? 0) + 1);
    }

    const current = state.currentDomain;
    return [...counts.entries()]
      .map(([domain, count]) => ({ domain, count, activeId: state.activeSessions[domain] }))
      .sort((a, b) => {
        if (a.domain === current) return -1;
        if (b.domain === current) return 1;
        if (b.count !== a.count) return b.count - a.count;
        return a.domain.localeCompare(b.domain);
      });
  }

  private renderGrid(): void {
    const current = this.popupService.getState().currentDomain;
    const entries = this.getDomainEntries().filter((entry) =>
      this.searchQuery ? entry.domain.toLowerCase().includes(this.searchQuery) : true
    );

    if (entries.length === 0) {
      this.siteGrid.innerHTML = this.renderEmptyState(
        this.searchQuery ? t("noSearchResults") : t("emptySessionsHint")
      );
      return;
    }

    this.siteGrid.innerHTML = entries
      .map((entry) => {
        const isCurrent = entry.domain === current;
        const safeDomain = escapeHtml(entry.domain);
        const badge =
          entry.count > 0
            ? `<span class="site-badge">${entry.count}</span>`
            : "";
        return `
        <article class="site-tile">
          <button type="button"
            class="site-button focus-ring ${isCurrent ? "active" : ""}"
            title="${safeDomain}" aria-label="${escapeHtml(t("viewSessionsFor", { domain: entry.domain }))}" data-site="${safeDomain}">
            <img alt="${safeDomain}" loading="lazy" decoding="async" />
            ${badge}
          </button>
          <div class="site-tile__label-row">
            <span class="site-tile__label" title="${safeDomain}">${safeDomain.length > 11 ? safeDomain.slice(0, 11) + ".." : safeDomain}</span>
            <span class="site-delete-icon" data-action="delete-domain" data-site="${safeDomain}" title="${escapeHtml(t("deleteAllSessionsFor", { domain: entry.domain }))}">
              <span class="material-symbols-rounded" aria-hidden="true">delete</span>
            </span>
          </div>
        </article>`;
      })
      .join("");

    this.siteGrid.querySelectorAll<HTMLImageElement>(".site-button img").forEach((img) => {
      const site = img.closest<HTMLElement>("[data-site]")?.dataset.site;
      if (site) this.bindFavicon(img, site);
    });
  }

  private renderEmptyState(message: string): string {
    return `
      <div class="empty-state">
        <img src="../assets/img/file-search.svg" alt="" class="empty-state__image" aria-hidden="true" />
        <p class="empty-state__text">${escapeHtml(message)}</p>
      </div>`;
  }

  private navigateToDetail(domain: string): void {
    this.selectedDomain = domain;
    this.renderDetail();
    this.showPage("detail");
  }

  private renderDetail(): void {
    const domain = this.selectedDomain;
    this.bindFavicon(this.detailSiteIcon, domain);
    this.detailSiteIcon.alt = domain;
    this.detailSiteName.textContent = domain.length > 14 ? domain.slice(0, 14) + ".." : domain;
    this.detailSiteName.title = domain;
    this.detailSiteTitle.textContent = domain;
    getElementByIdSafe("sessions-heading").textContent = t("savedSessionsFor", { domain });

    const state = this.popupService.getState();
    const sessions = state.sessions.filter((s) => s.domain === domain);
    const activeId = state.activeSessions[domain];

    this.sessionCount.textContent = tPlural("sessionCount", sessions.length);

    if (sessions.length === 0) {
      this.sessionsList.innerHTML = `
        <li class="session-empty">
          <span class="material-symbols-rounded" aria-hidden="true">account_circle</span>
          <p>${escapeHtml(t("noSessionsForWebsite"))}</p>
        </li>`;
      return;
    }

    this.sessionsList.innerHTML = sessions.map((session) => this.renderSessionItem(session, activeId)).join("");
  }

  private renderSessionItem(session: SessionData, activeId?: string): string {
    const isActive = session.id === activeId;
    const safeName = escapeHtml(session.name);
    return `
      <li role="listitem">
        <article class="session-item ${isActive ? "active" : ""}"
          title="${escapeHtml(t("switchToAccount"))}" data-action="switch-session" data-session-id="${session.id}">
          <div class="session-item__body">
            <span class="material-symbols-rounded session-item__icon" aria-hidden="true">account_circle</span>
            <div class="session-item__info">
              <h3 class="session-item__name">${safeName}</h3>
              <p class="session-item__meta">
                <time datetime="${new Date(session.lastUsed).toISOString()}">${escapeHtml(t("lastUsed", { time: this.formatLastUsed(session.lastUsed) }))}</time>
                ${isActive ? `<span class="session-item__badge">${escapeHtml(t("active"))}</span>` : ""}
              </p>
            </div>
          </div>
          <nav class="session-item__actions" aria-label="${escapeHtml(t("sessionActions"))}">
            <button type="button" class="icon-btn"
              title="${escapeHtml(t("rename"))}" aria-label="${escapeHtml(t("renameAria", { name: session.name }))}" data-action="edit-session" data-session-id="${session.id}">
              <span class="material-symbols-rounded" aria-hidden="true">edit</span>
            </button>
            <button type="button" class="icon-btn"
              title="${escapeHtml(t("delete"))}" aria-label="${escapeHtml(t("deleteAria", { name: session.name }))}" data-action="delete-session" data-session-id="${session.id}">
              <span class="material-symbols-rounded" aria-hidden="true">delete</span>
            </button>
          </nav>
        </article>
      </li>`;
  }

  private openSaveModal(): void {
    if (!this.requireExtension()) return;

    const state = this.popupService.getState();
    this.websiteUrlInput.value = state.currentTab?.url ?? "";
    this.websiteUrlInput.readOnly = true;
    this.sessionNameInput.value = "";
    this.clearFieldError(this.sessionNameInput, this.sessionNameError);
    this.show(this.saveModal);
    this.sessionNameInput.focus();
  }

  private async handleConfirmSave(): Promise<void> {
    if (!this.requireExtension()) return;

    const name = this.sessionNameInput.value.trim();
    if (!name) {
      this.showFieldError(this.sessionNameInput, this.sessionNameError, t("enterSessionName"));
      return;
    }

    try {
      await this.withLoading(t("savingSession"), async () => {
        await this.popupService.saveCurrentSession(name);
      });
      this.hide(this.saveModal);
      this.refreshAfterChange();
      this.showToast(t("sessionSaved", { name }));
    } catch (error) {
      console.error("Save session error:", error);
      this.showFieldError(
        this.sessionNameInput,
        this.sessionNameError,
        translateError(handleError(error, "save session"))
      );
    }
  }

  private async handleCreateNewSession(): Promise<void> {
    if (!this.requireExtension()) return;

    try {
      await this.withLoading(t("clearingSession"), async () => {
        await this.popupService.createNewSession();
      });
      this.refreshAfterChange();
      this.showToast(t("sessionCleared"));
    } catch (error) {
      console.error("Create new session error:", error);
      this.showToast(translateError(handleError(error, "create new session")));
    }
  }

  private async handleSwitch(sessionId: string): Promise<void> {
    if (!this.requireExtension()) return;

    try {
      await this.withLoading(t("switchingSession"), async () => {
        await this.popupService.switchToSession(sessionId);
      });
      this.refreshAfterChange();
      await this.rateUsManager.recordSuccessfulSwitch();
      this.updateRateUsVisibility();
      this.showToast(t("sessionSwitched"));
    } catch (error) {
      console.error("Switch session error:", error);
      this.showToast(translateError(handleError(error, "switch session")));
    }
  }

  private updateRateUsVisibility(): void {
    this.rateUsBtn.classList.toggle("hidden", !this.rateUsManager.shouldShow());
  }

  private async handleRateUs(): Promise<void> {
    const url = this.rateUsManager.getStoreUrl();

    try {
      if (this.isExtensionEnvironment && typeof chrome.tabs?.create === "function") {
        await chrome.tabs.create({ url });
      } else {
        window.open(url, "_blank", "noopener,noreferrer");
      }

      await this.rateUsManager.markClicked();
      this.updateRateUsVisibility();
    } catch (error) {
      console.error("Open Chrome Web Store error:", error);
      this.showToast(t("unableToOpenStore"));
    }
  }

  private openRenameModal(sessionId: string): void {
    if (!this.requireExtension()) return;

    const session = this.popupService.getSession(sessionId);
    if (!session) {
      this.showToast(t("sessionNotFound"));
      return;
    }

    this.renameSessionId = sessionId;
    this.renameInput.value = session.name;
    this.clearFieldError(this.renameInput, this.renameError);
    this.show(this.renameModal);
    this.renameInput.focus();
    this.renameInput.select();
  }

  private async handleConfirmRename(): Promise<void> {
    if (!this.requireExtension()) return;

    const newName = this.renameInput.value.trim();
    if (!newName) {
      this.showFieldError(this.renameInput, this.renameError, t("sessionNameEmpty"));
      return;
    }

    try {
      await this.popupService.renameSession(this.renameSessionId, newName);
      this.hide(this.renameModal);
      this.refreshAfterChange();
      this.showToast(t("sessionRenamed"));
    } catch (error) {
      console.error("Rename session error:", error);
      this.showFieldError(this.renameInput, this.renameError, translateError(handleError(error, "rename session")));
    }
  }

  private openDeleteModal(sessionId: string): void {
    if (!this.requireExtension()) return;

    const session = this.popupService.getSession(sessionId);
    if (!session) {
      this.showToast(t("sessionNotFound"));
      return;
    }

    this.deleteSessionId = sessionId;
    this.deleteTargetDomain = "";
    this.deleteAllWebsites = false;
    const modalTitle = getElementByIdSafe("deleteModalTitle");
    const modalMessage = getElementByIdSafe("deleteModalMessage");
    const confirmBtn = getElementByIdSafe("confirmDeleteModal");

    modalTitle.textContent = t("deleteSession");
    modalMessage.textContent = t("deleteSessionMessage", { name: session.name });
    confirmBtn.querySelector("span:last-child")!.textContent = t("delete");
    this.configureDeleteConfirmation(false);
    this.show(this.deleteModal);
  }

  private async handleDeleteDomain(domain: string): Promise<void> {
    if (!this.requireExtension()) return;
    if (!domain) return;

    this.deleteTargetDomain = domain;
    this.deleteAllWebsites = false;
    const modalTitle = getElementByIdSafe("deleteModalTitle");
    const modalMessage = getElementByIdSafe("deleteModalMessage");
    const confirmBtn = getElementByIdSafe("confirmDeleteModal");

    modalTitle.textContent = t("deleteWebsite");
    modalMessage.textContent = t("deleteWebsiteMessage", {
      domain,
      count: this.popupService.getState().sessions.filter((s) => s.domain === domain).length,
    });
    confirmBtn.querySelector("span:last-child")!.textContent = t("deleteWebsite");
    this.configureDeleteConfirmation(false);
    this.show(this.deleteModal);
  }

  private async handleConfirmDelete(): Promise<void> {
    if (!this.requireExtension()) return;

    if (this.deleteAllWebsites) {
      if (this.deleteConfirmationInput.value !== PopupController.DELETE_ALL_CONFIRMATION) {
        this.updateDeleteConfirmation();
        return;
      }

      this.deleteAllWebsites = false;
      try {
        await this.withLoading(t("deletingAllSessions"), async () => {
          await this.popupService.deleteAllSessions();
        });
        this.hide(this.deleteModal);
        this.selectedDomain = "";
        this.showPage("main");
        this.refreshAfterChange();
        this.showToast(t("allDeleted"));
      } catch (error) {
        console.error("Delete all sessions error:", error);
        this.showToast(translateError(handleError(error, "delete all sessions")));
      }
      return;
    }

    // If a domain is targeted, delete by domain
    if (this.deleteTargetDomain) {
      const domain = this.deleteTargetDomain;
      this.deleteTargetDomain = "";
      try {
        await this.withLoading(t("deletingSessions"), async () => {
          await this.popupService.deleteSessionsByDomain(domain);
        });
        this.hide(this.deleteModal);
        if (this.selectedDomain === domain) {
          this.selectedDomain = "";
          this.showPage("main");
        }
        this.refreshAfterChange();
        this.showToast(t("domainSessionsDeleted", { domain }));
      } catch (error) {
        console.error("Delete domain error:", error);
        this.showToast(translateError(handleError(error, "delete domain")));
      }
      return;
    }

    // Otherwise delete a single session
    try {
      await this.popupService.deleteSession(this.deleteSessionId);
      this.hide(this.deleteModal);
      this.refreshAfterChange();
      this.showToast(t("sessionDeleted"));
    } catch (error) {
      console.error("Delete session error:", error);
      this.showToast(translateError(handleError(error, "delete session")));
    }
  }

  private refreshAfterChange(): void {
    this.renderGrid();
    if (!this.detailPage.classList.contains("hidden") && this.selectedDomain) {
      this.renderDetail();
    }
  }

  private bindFavicon(img: HTMLImageElement, domain: string): void {
    const origin = `https://${domain}`;
    const sources = [
      `${origin}/favicon.ico`,
      `https://www.google.com/s2/favicons?sz=64&domain=${encodeURIComponent(domain)}`,
      PopupController.FAVICON_FALLBACK,
    ];

    let attempt = 0;
    img.onerror = () => {
      attempt += 1;
      if (attempt < sources.length) {
        img.src = sources[attempt];
      } else {
        img.onerror = null;
      }
    };

    img.onload = () => {
      img.onerror = null;
    };

    img.src = sources[0];
  }

  private formatLastUsed(timestamp: number): string {
    const diffMs = Date.now() - timestamp;
    const diffHours = Math.floor(diffMs / (1000 * 60 * 60));
    const diffDays = Math.floor(diffHours / 24);

    if (diffDays > 0) return tPlural("daysAgo", diffDays);
    if (diffHours > 0) return tPlural("hoursAgo", diffHours);
    return t("justNow");
  }

  private requireExtension(): boolean {
    if (!this.isExtensionEnvironment) {
      this.showToast(t("extensionRequired"));
      return false;
    }
    return true;
  }

  private show(modal: HTMLElement): void {
    modal.classList.remove("hidden");
  }

  private hide(modal: HTMLElement): void {
    modal.classList.add("hidden");
  }

  private hideAllModals(): void {
    [this.saveModal, this.renameModal, this.deleteModal].forEach((modal) => this.hide(modal));
  }

  private async withLoading<T>(message: string, operation: () => Promise<T>): Promise<T> {
    this.loadingText.textContent = message;
    this.loadingOverlay.classList.remove("hidden");
    try {
      return await operation();
    } finally {
      this.loadingOverlay.classList.add("hidden");
    }
  }

  private showFieldError(input: HTMLInputElement, errorEl: HTMLElement, message: string): void {
    input.classList.add("input-error");
    errorEl.textContent = message;
    errorEl.classList.remove("hidden");
  }

  private clearFieldError(input: HTMLInputElement, errorEl: HTMLElement): void {
    input.classList.remove("input-error");
    errorEl.textContent = "";
    errorEl.classList.add("hidden");
  }

  private showToast(message: string): void {
    this.toastManager.show(message);
  }
}

document.addEventListener("DOMContentLoaded", async () => {
  try {
    const controller = new PopupController();
    await controller.initialize();

    if (typeof chrome !== "undefined" && typeof chrome.tabs !== "undefined") {
      const refresh = () => {
        controller.initialize().catch((error) => console.error("Re-initialize error:", error));
      };

      const tabActivatedListener = () => refresh();
      const tabUpdatedListener = (_: number, changeInfo: chrome.tabs.TabChangeInfo) => {
        if (changeInfo.status === "complete") refresh();
      };

      chrome.tabs.onActivated.addListener(tabActivatedListener);
      chrome.tabs.onUpdated.addListener(tabUpdatedListener);

      const cleanup = () => {
        try {
          chrome.tabs.onActivated.removeListener(tabActivatedListener);
          chrome.tabs.onUpdated.removeListener(tabUpdatedListener);
        } catch (error) {
          console.error("Cleanup error:", error);
        }
      };

      window.addEventListener("beforeunload", cleanup);
      window.addEventListener("unload", cleanup);
    }
  } catch (error) {
    console.error("Failed to setup popup:", error);
  }
});
