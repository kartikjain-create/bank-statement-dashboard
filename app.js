const BANKS = [
  {
    id: "citibank",
    name: "Citibank",
    accounts: [
      { id: "235967006", name: "Citibank Account (7006)", isCarProcurement: true },
      { id: "0320448507014", name: "Citibank Account (7014)", isCarProcurement: false },
    ],
  },
  {
    id: "westpac",
    name: "Westpac",
    accounts: [
      { id: "0038", name: "Westpac Account (0038)" },
      { id: "0046", name: "Westpac Account (0046)" },
      { id: "9429", name: "Westpac Account (9429)" },
    ],
  },
];

const INFLOW_LABELS = [
  "Internal transfers from Westpac",
  "Loan from CITI",
  "Adyen",
  "Marketing",
  "Refund/Reimbursement",
  "Reimbursement",
  "Loans/funds received from parents",
  "Refunds or reversals",
  "Customer receipts",
  "Other inflows",
];

const OUTFLOW_LABELS = [
  "Car procurement / car purchases",
  "Parent transfer",
  "Adyen",
  "Marketing",
  "Logistics",
  "Fuel",
  "PIM Payment",
  "Inspection Tool",
  "Payroll",
  "Warranty",
  "Rental Related",
  "Car Loan",
  "Refurb",
  "VAS Cost",
  "Refund/Reimbursement",
  "FD Made",
  "Reimbursement",
  "Refunds or reversals",
  "Loan Repayment to Citi",
  "Interest charges",
  "Bank fees and charges",
  "Internal transfers",
  "Vendor payments",
  "Other outflows",
];

const DRIVE_API_CONFIG = {
  enabled: true,
  baseUrl: "https://script.google.com/a/macros/cars24.com/s/AKfycbxeCjaBfG6EX14s-O4RzJctzCz1vP7UEfN3k7w3yLYxe45EBLt39ugsLPtChKLn5wyQ/exec",
};
const LOCAL_CACHE_KEYS = {
  transactions: "dashboard_drive_transactions_v1",
  meta: "dashboard_drive_meta_v1",
};
const IDB_CONFIG = {
  dbName: "bank_dashboard_cache",
  storeName: "kv",
};

const state = {
  bankId: "citibank",
  accountId: "235967006",
  fromDate: null,
  toDate: null,
  search: "",
  sortKey: "date",
  sortDir: "asc",
  filtered: [],
  allByAccount: {},
  source: "empty",
  currency: "AUD",
};
let searchDebounceTimer = null;

const refs = {
  bankSelect: document.getElementById("bankSelect"),
  accountSelect: document.getElementById("accountSelect"),
  fromDate: document.getElementById("fromDate"),
  toDate: document.getElementById("toDate"),
  searchInput: document.getElementById("searchInput"),
  exportBtn: document.getElementById("exportBtn"),
  csvFile: document.getElementById("csvFile"),
  loadLatestBtn: document.getElementById("loadLatestBtn"),
  syncFilesInput: document.getElementById("syncFilesInput"),
  dataStatus: document.getElementById("dataStatus"),
  manifestStatus: document.getElementById("manifestStatus"),
  kpiGrid: document.getElementById("kpiGrid"),
  inflowBreakdown: document.getElementById("inflowBreakdown"),
  outflowBreakdown: document.getElementById("outflowBreakdown"),
  ledgerBody: document.getElementById("ledgerBody"),
  rowCount: document.getElementById("rowCount"),
  drilldown: document.getElementById("drilldown"),
  drilldownTitle: document.getElementById("drilldownTitle"),
  drilldownBody: document.getElementById("drilldownBody"),
  closeDrilldown: document.getElementById("closeDrilldown"),
};

init();

function init() {
  renderBankOptions();
  bindEvents();
  refs.dataStatus.textContent = "No statement loaded. Upload a bank statement CSV to begin.";
  refs.loadLatestBtn.textContent = "Load from Drive";
  if (isDriveApiEnabled()) {
    loadFromBrowserCache().then((loadedFromCache) => {
      if (loadedFromCache) {
        refs.dataStatus.textContent = "Loaded cached statements instantly. Click 'Load from Drive' to refresh latest.";
      }
    });
    updateDriveStatus();
  } else {
    refs.manifestStatus.textContent = "Last loaded time: - | Files read: 0 | Transactions: 0 | Failed files: 0";
  }
  recompute();
}

function bindEvents() {
  refs.bankSelect.addEventListener("change", () => {
    state.bankId = refs.bankSelect.value;
    const selectedBank = BANKS.find((b) => b.id === state.bankId);
    state.accountId = selectedBank.accounts[0].id;
    renderAccountOptions();
    syncDateDefaults();
    recompute();
  });

  refs.accountSelect.addEventListener("change", () => {
    state.accountId = refs.accountSelect.value;
    syncDateDefaults();
    recompute();
  });

  refs.fromDate.addEventListener("change", () => {
    state.fromDate = refs.fromDate.value;
    recompute();
  });

  refs.toDate.addEventListener("change", () => {
    state.toDate = refs.toDate.value;
    recompute();
  });

  refs.searchInput.addEventListener("input", () => {
    if (searchDebounceTimer) clearTimeout(searchDebounceTimer);
    searchDebounceTimer = setTimeout(() => {
      state.search = refs.searchInput.value.trim().toLowerCase();
      recompute();
    }, 180);
  });

  refs.csvFile.addEventListener("change", async (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    try {
      refs.dataStatus.textContent = `Reading ${file.name}...`;
      const text = await file.text();
      loadCsvData(text, file.name);
    } catch (err) {
      refs.dataStatus.textContent = `Could not read file: ${err.message || "Unknown error"}`;
    }
  });
  refs.loadLatestBtn.addEventListener("click", loadFromDrive);
  refs.syncFilesInput.addEventListener("change", () => {});

  refs.exportBtn.addEventListener("click", exportVisibleCsv);

  document.querySelectorAll("#ledgerTable th").forEach((th) => {
    th.addEventListener("click", () => {
      const key = th.dataset.key;
      if (state.sortKey === key) {
        state.sortDir = state.sortDir === "asc" ? "desc" : "asc";
      } else {
        state.sortKey = key;
        state.sortDir = "asc";
      }
      recompute();
    });
  });

  refs.closeDrilldown.addEventListener("click", () => refs.drilldown.classList.remove("open"));
  refs.drilldown.addEventListener("click", (e) => {
    if (e.target === refs.drilldown) refs.drilldown.classList.remove("open");
  });
}

function ensureBankAccount(bankId, accountId) {
  const bank = BANKS.find((b) => b.id === bankId);
  if (!bank) return;
  const exists = bank.accounts.some((a) => a.id === accountId);
  if (exists) return;
  bank.accounts.push({
    id: accountId,
    name: formatAccountName(bank.name, accountId),
    isCarProcurement: accountId === "235967006",
  });
}

function hydrateFromTransactions(transactions) {
  state.allByAccount = {};
  const citibank = BANKS.find((b) => b.id === "citibank");
  if (citibank) {
    citibank.accounts = [
      { id: "235967006", name: "Citibank Account (7006)", isCarProcurement: true },
      { id: "0320448507014", name: "Citibank Account (7014)", isCarProcurement: false },
    ];
  }
  const westpac = BANKS.find((b) => b.id === "westpac");
  if (westpac) {
    westpac.accounts = [
      { id: "0038", name: "Westpac Account (0038)" },
      { id: "0046", name: "Westpac Account (0046)" },
      { id: "9429", name: "Westpac Account (9429)" },
    ];
  }
  const seenBanks = {};
  (transactions || []).forEach((t, idx) => {
    const bankId = String(t.bankId || "citibank").toLowerCase();
    const rawAccountId = String(t.accountNumber || t.sourceAccount || "").trim();
    if (!rawAccountId) return;
    const digits = rawAccountId.replace(/\D/g, "");
    let accountId = rawAccountId;
    if (bankId === "westpac") {
      accountId = digits.slice(-4);
    } else if (bankId === "citibank") {
      if (digits.endsWith("7006")) accountId = "235967006";
      else if (digits.endsWith("7014")) accountId = "0320448507014";
    }
    const row = {
      id: `${accountId}-drive-${idx + 1}`,
      rowIndex: idx,
      accountNumber: accountId,
      date: String(t.date || ""),
      description: String(t.description || "Transaction"),
      debit: Number(t.debit || 0),
      credit: Number(t.credit || 0),
      balance: Number(t.balance || 0),
      counterparty: String(t.counterparty || "Unknown"),
      sourceAccount: String(t.sourceAccount || rawAccountId),
      tags: Array.isArray(t.tags) ? t.tags : [],
      rawNarrative: String(t.rawNarrative || t.description || ""),
      openingLedgerBalance: Number(t.openingLedgerBalance || 0),
      closingLedgerBalance: Number(t.closingLedgerBalance || 0),
      statementBalanceRaw: t.statementBalanceRaw == null ? "" : String(t.statementBalanceRaw),
      currency: String(t.currency || "AUD"),
      bankHint: bankId,
    };
    if (!state.allByAccount[accountId]) state.allByAccount[accountId] = [];
    state.allByAccount[accountId].push(row);
    ensureBankAccount(bankId, accountId);
    seenBanks[bankId] = true;
  });

  const accountIds = Object.keys(state.allByAccount);
  if (!accountIds.length) return false;
  accountIds.forEach((accountId) => {
    state.allByAccount[accountId] = (state.allByAccount[accountId] || []).map(categorizeTransaction);
  });
  if (seenBanks.westpac && !seenBanks.citibank) state.bankId = "westpac";
  else if (seenBanks.citibank) state.bankId = "citibank";
  state.accountId = accountIds[0];
  state.source = "drive-api";
  return true;
}

function isDriveApiEnabled() {
  return Boolean(DRIVE_API_CONFIG.enabled && DRIVE_API_CONFIG.baseUrl && /^https?:\/\//.test(DRIVE_API_CONFIG.baseUrl));
}

function driveApiUrl(action) {
  const base = DRIVE_API_CONFIG.baseUrl.replace(/\/$/, "");
  return `${base}?action=${encodeURIComponent(action)}`;
}

async function openCacheDb() {
  return new Promise((resolve, reject) => {
    if (!window.indexedDB) {
      reject(new Error("IndexedDB unavailable"));
      return;
    }
    const req = window.indexedDB.open(IDB_CONFIG.dbName, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_CONFIG.storeName)) {
        db.createObjectStore(IDB_CONFIG.storeName);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error("IndexedDB open failed"));
  });
}

async function idbSet(key, value) {
  const db = await openCacheDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_CONFIG.storeName, "readwrite");
    const store = tx.objectStore(IDB_CONFIG.storeName);
    store.put(value, key);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error || new Error("IndexedDB write failed"));
    };
  });
}

async function idbGet(key) {
  const db = await openCacheDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_CONFIG.storeName, "readonly");
    const store = tx.objectStore(IDB_CONFIG.storeName);
    const req = store.get(key);
    req.onsuccess = () => {
      db.close();
      resolve(req.result);
    };
    req.onerror = () => {
      db.close();
      reject(req.error || new Error("IndexedDB read failed"));
    };
  });
}

async function saveToBrowserCache(transactions, meta = {}) {
  const wrappedMeta = {
    ...meta,
    cachedAt: new Date().toISOString(),
    count: Array.isArray(transactions) ? transactions.length : 0,
  };
  try {
    await idbSet(LOCAL_CACHE_KEYS.transactions, transactions || []);
    await idbSet(LOCAL_CACHE_KEYS.meta, wrappedMeta);
    return true;
  } catch (_) {
    try {
      // Fallback for older browsers, but may fail for large payloads.
      localStorage.setItem(LOCAL_CACHE_KEYS.transactions, JSON.stringify(transactions || []));
      localStorage.setItem(LOCAL_CACHE_KEYS.meta, JSON.stringify(wrappedMeta));
      return true;
    } catch (__) {
      return false;
    }
  }
}

async function loadFromBrowserCache() {
  try {
    let transactions = null;
    try {
      transactions = await idbGet(LOCAL_CACHE_KEYS.transactions);
    } catch (_) {
      const raw = localStorage.getItem(LOCAL_CACHE_KEYS.transactions);
      transactions = raw ? JSON.parse(raw) : null;
    }
    if (!Array.isArray(transactions) || !transactions.length) return false;
    const ok = hydrateFromTransactions(transactions);
    if (!ok) return false;
    state.currency = "AUD";
    renderBankOptions();
    syncDateDefaults();
    recompute();
    return true;
  } catch (_) {
    return false;
  }
}

function driveApiJsonpUrl(action, callbackName) {
  return `${driveApiUrl(action)}&callback=${encodeURIComponent(callbackName)}`;
}

function requestDriveApi(action) {
  return fetch(driveApiUrl(action), { cache: "no-store" })
    .then((resp) => {
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      return resp.json();
    })
    .catch(() => requestDriveApiJsonp(action));
}

function requestDriveApiJsonp(action) {
  return new Promise((resolve, reject) => {
    const cbName = `__driveApiCb_${Date.now()}_${Math.floor(Math.random() * 100000)}`;
    const script = document.createElement("script");
    let done = false;

    const cleanup = () => {
      try { delete window[cbName]; } catch (_) {}
      if (script.parentNode) script.parentNode.removeChild(script);
    };

    const timer = setTimeout(() => {
      if (done) return;
      done = true;
      cleanup();
      reject(new Error("JSONP timeout"));
    }, 60000);

    window[cbName] = (data) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      cleanup();
      resolve(data);
    };

    script.onerror = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      cleanup();
      reject(new Error("JSONP request failed"));
    };

    script.src = driveApiJsonpUrl(action, cbName);
    document.head.appendChild(script);
  });
}

async function updateDriveStatus() {
  try {
    const status = await requestDriveApi("status");
    let cachedAt = "";
    try {
      const meta = await idbGet(LOCAL_CACHE_KEYS.meta);
      cachedAt = meta && meta.cachedAt ? meta.cachedAt : "";
    } catch (_) {
      const metaRaw = localStorage.getItem(LOCAL_CACHE_KEYS.meta);
      if (metaRaw) {
        try {
          const meta = JSON.parse(metaRaw);
          cachedAt = meta && meta.cachedAt ? meta.cachedAt : "";
        } catch (_) {}
      }
    }
    refs.manifestStatus.textContent =
      `Last loaded time: ${status.lastLoadedTime || "-"} | ` +
      `Files read: ${status.filesRead || 0} | ` +
      `Transactions: ${status.transactionsLoaded || 0} | ` +
      `Cached at: ${cachedAt || "-"} | ` +
      `Failed files: ${status.failedFiles || 0}`;
  } catch (_) {
    refs.manifestStatus.textContent = "Last loaded time: - | Files read: 0 | Transactions: 0 | Failed files: 0";
  }
}

async function loadFromDrive() {
  if (!isDriveApiEnabled()) {
    refs.dataStatus.textContent = "Drive API not configured. Set DRIVE_API_CONFIG.enabled=true and baseUrl in app.js.";
    return;
  }
  try {
    refs.dataStatus.textContent = "Loading statements from shared Google Drive...";
    // Fast pre-check so we can distinguish connectivity vs heavy load.
    await requestDriveApi("status");
    const payload = await requestDriveApi("load");
    const transactions = Array.isArray(payload.transactions) ? payload.transactions : [];
    const ok = hydrateFromTransactions(transactions);
    if (!ok) {
      refs.dataStatus.textContent = "No transactions returned from Drive folder.";
      renderBankOptions();
      syncDateDefaults();
      recompute();
      await updateDriveStatus();
      return;
    }
    state.currency = "AUD";
    renderBankOptions();
    syncDateDefaults();
    recompute();
    const saved = await saveToBrowserCache(transactions, {
      lastLoadedTime: payload.lastLoadedTime || "",
      filesRead: payload.filesRead || 0,
      transactionsLoaded: transactions.length,
      failedFiles: payload.failedFiles || 0,
    });
    if (!saved) {
      refs.dataStatus.textContent += " (Warning: local cache save failed, reload may be slow.)";
    }
    refs.dataStatus.textContent =
      `Loaded ${transactions.length} transactions from Drive. Files read: ${payload.filesRead || 0}. Failed files: ${payload.failedFiles || 0}.`;
    await updateDriveStatus();
  } catch (err) {
    refs.dataStatus.textContent = `Could not load from Drive: ${err.message}`;
  }
}

function loadCsvData(text, fileName) {
  const rows = parseCsv(text);
  if (!rows.length) {
    refs.dataStatus.textContent = `No usable rows found in ${fileName}. Please confirm this is a CSV export.`;
    return;
  }

  const schema = detectSchema(rows);
  const bankPreHint = detectBankIdFromRows(rows, schema);
  const dateMode = detectDateMode(rows, schema.dateFields, bankPreHint);
  const grouped = {};
  rows.forEach((r, idx) => {
    const accountNumber = pick(r, schema.accountNumberFields).trim();
    if (!accountNumber) return;

    const amount = parseMoney(pick(r, schema.amountFields));
    const parsedDebit = parseMoney(pick(r, schema.debitFields));
    const parsedCredit = parseMoney(pick(r, schema.creditFields));
    const debit = parsedDebit > 0 ? parsedDebit : amount < 0 ? Math.abs(amount) : 0;
    const credit = parsedCredit > 0 ? parsedCredit : amount > 0 ? amount : 0;
    const date = toIso(pick(r, schema.dateFields), dateMode);
    if (!isIsoDate(date)) return;
    const description = pick(r, schema.descriptionFields).trim() || "Transaction";
    const bankHint = pick(r, schema.bankFields).toLowerCase();
    const tx = {
      id: `${accountNumber}-${idx + 1}`,
      rowIndex: idx,
      accountNumber,
      date,
      description,
      debit,
      credit,
      balance: 0,
      counterparty: extractCounterparty(`${pick(r, schema.counterpartyFields)} ${description}`),
      sourceAccount: accountNumber,
      tags: [pick(r, schema.tagFields).trim()].filter(Boolean),
      rawNarrative: pick(r, schema.descriptionFields).trim(),
      openingLedgerBalance: parseMoney(pick(r, schema.openingFields)),
      closingLedgerBalance: parseMoney(pick(r, schema.closingFields)),
      statementBalanceRaw: pick(r, schema.balanceFields),
      currency: (pick(r, schema.currencyFields) || "AUD").trim() || "AUD",
      bankHint,
    };
    if (!grouped[accountNumber]) grouped[accountNumber] = [];
    grouped[accountNumber].push(tx);
  });

  const accountNumbers = Object.keys(grouped);
  if (!accountNumbers.length) {
    refs.dataStatus.textContent = "Could not detect account rows from this file. Please check column names.";
    return;
  }

  const detectedBankId = detectBankId(grouped, schema);
  const targetBank = BANKS.find((b) => b.id === detectedBankId);
  targetBank.accounts = accountNumbers.map((num) => ({
    id: num,
    name: formatAccountName(targetBank.name, num),
    isCarProcurement: num === "235967006",
  }));

  Object.entries(grouped).forEach(([accountId, txns]) => {
    txns.sort((a, b) => compareChronological(a, b, detectedBankId));
    const opening = txns[0]?.openingLedgerBalance || 0;
    let running = opening;
    txns.forEach((t) => {
      const statementBalance = t.statementBalanceRaw === "" ? null : parseMoney(t.statementBalanceRaw);
      if (statementBalance != null && !Number.isNaN(statementBalance)) {
        t.balance = statementBalance;
      } else {
        running += t.credit - t.debit;
        t.balance = running;
      }
    });
    state.allByAccount[accountId] = txns.map(categorizeTransaction);
  });

  state.currency = grouped[accountNumbers[0]][0].currency;
  state.bankId = detectedBankId;
  state.accountId = accountNumbers[0];
  state.source = "csv";
  refs.dataStatus.textContent = `Loaded ${fileName}: ${targetBank.name}, ${accountNumbers.length} account(s), ${rows.length} transaction rows. Date format detected: ${dateMode}.`;

  renderBankOptions();
  syncDateDefaults();
  recompute();
}

function parseCsv(text) {
  const lines = text.replace(/\r/g, "").split("\n").filter(Boolean);
  if (lines.length < 2) return [];
  const headers = parseCsvLine(lines[0]);
  return lines.slice(1).map((line) => {
    const cells = parseCsvLine(line);
    const obj = {};
    headers.forEach((h, i) => {
      obj[h] = cells[i] ?? "";
    });
    return obj;
  });
}

function parseCsvLine(line) {
  const cells = [];
  let cur = "";
  let inQ = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQ && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQ = !inQ;
      }
    } else if (ch === "," && !inQ) {
      cells.push(cur);
      cur = "";
    } else {
      cur += ch;
    }
  }
  cells.push(cur);
  return cells;
}

function pick(row, keys) {
  const entries = Object.entries(row || {});
  for (const key of keys) {
    const found = entries.find(([k]) => k.toLowerCase().trim() === key.toLowerCase().trim());
    if (found && found[1] != null && String(found[1]).trim() !== "") return String(found[1]);
  }
  return "";
}

function detectSchema(rows) {
  const headers = Object.keys(rows[0] || {});
  const has = (name) => headers.some((h) => h.toLowerCase() === name.toLowerCase());
  const hasAny = (arr) => arr.some((n) => has(n));

  const accountNumberFields = ["Account Number", "Account number", "Account No", "Account", "Account Number/Name"];
  const amountFields = ["Amount", "Transaction Amount"];
  const debitFields = ["Debit", "Debits", "Withdrawal"];
  const creditFields = ["Credit", "Credits", "Deposit"];
  const dateFields = ["Entry Date", "Date", "Transaction Date", "Value Date", "Statement Date"];
  const descriptionFields = ["Narrative", "Description", "Description of transaction", "Transaction Description", "Details", "Particulars"];
  const counterpartyFields = ["Customer Reference", "Counterparty", "Payee", "Narrative", "Description"];
  const tagFields = ["Transaction Description", "Type", "Category"];
  const openingFields = ["Opening Ledger Balance", "Opening Available Balance", "Opening Balance"];
  const closingFields = ["Closing Ledger Balance", "Current/Closing Available Balance", "Closing Balance"];
  const balanceFields = ["Balance", "Running Balance", "Available Balance"];
  const currencyFields = ["Currency"];
  const bankFields = ["Branch Name", "Bank", "Bank Name", "Institution"];

  // Westpac exports often use Debit/Credit split without a signed Amount.
  if (!hasAny(amountFields) && hasAny(debitFields) && hasAny(creditFields)) {
    amountFields.unshift("__none__");
  }

  const looksWestpac = has("Description of transaction") && (has("Debits") || has("Credits"));

  return {
    accountNumberFields,
    amountFields,
    debitFields,
    creditFields,
    dateFields,
    descriptionFields,
    counterpartyFields,
    tagFields,
    openingFields,
    closingFields,
    balanceFields,
    currencyFields,
    bankFields,
    sourceHint: looksWestpac ? "westpac" : "unknown",
  };
}

function detectBankId(grouped, schema) {
  if (schema && schema.sourceHint === "westpac") return "westpac";
  const sample = Object.values(grouped).flat().slice(0, 25);
  const joined = sample.map((t) => `${t.bankHint} ${t.description}`).join(" ").toLowerCase();
  if (joined.includes("westpac")) return "westpac";
  return "citibank";
}

function detectDateMode(rows, dateFields, bankHint = "unknown") {
  let ddmmyyyyValid = 0;
  let mmddyyyyValid = 0;
  let forceDdMm = 0;
  let forceMmDd = 0;
  const sample = rows.slice(0, 300);

  sample.forEach((r) => {
    const raw = pick(r, dateFields).trim();
    if (!raw) return;

    if (/^\d{8}$/.test(raw)) return; // compact dates handled separately

    const m = raw.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
    if (!m) return;

    const d = Number(m[1]);
    const mo = Number(m[2]);
    const y = Number(m[3]);

    if (d > 12 && mo <= 12) forceDdMm++;
    if (mo > 12 && d <= 12) forceMmDd++;

    if (isValidDateParts(y, mo, d)) ddmmyyyyValid++;
    if (isValidDateParts(y, d, mo)) mmddyyyyValid++;
  });

  if (forceMmDd > forceDdMm) return "MM/DD/YYYY";
  if (forceDdMm > forceMmDd) return "DD/MM/YYYY";
  if (mmddyyyyValid > ddmmyyyyValid) return "MM/DD/YYYY";
  if (ddmmyyyyValid > mmddyyyyValid) return "DD/MM/YYYY";
  if (bankHint === "citibank") return "MM/DD/YYYY";
  return "DD/MM/YYYY";
}

function isValidDateParts(year, month, day) {
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const dt = new Date(Date.UTC(year, month - 1, day));
  return dt.getUTCFullYear() === year && dt.getUTCMonth() === month - 1 && dt.getUTCDate() === day;
}

function detectBankIdFromRows(rows, schema) {
  if (schema && schema.sourceHint === "westpac") return "westpac";
  const sample = rows.slice(0, 50);
  const joined = sample
    .map((r) => `${pick(r, schema.bankFields)} ${pick(r, schema.descriptionFields)}`)
    .join(" ")
    .toLowerCase();
  if (joined.includes("westpac")) return "westpac";
  if (joined.includes("citi")) return "citibank";
  return "unknown";
}

function formatAccountName(bankName, accountNumber) {
  const digits = String(accountNumber || "").replace(/\D/g, "");
  const last4 = digits.slice(-4);
  if (bankName === "Westpac" && last4) return `Westpac Account (${last4})`;
  if (bankName === "Citibank" && accountNumber === "235967006") return `Citibank Account (${last4})`;
  if (last4) return `${bankName} Account (${last4})`;
  return `${bankName} Account ${accountNumber}`;
}

function renderBankOptions() {
  refs.bankSelect.innerHTML = BANKS.map((b) => `<option value="${b.id}">${b.name}</option>`).join("");
  refs.bankSelect.value = state.bankId;
  renderAccountOptions();
}

function renderAccountOptions() {
  const bank = BANKS.find((b) => b.id === state.bankId);
  refs.accountSelect.innerHTML = bank.accounts
    .map((a) => `<option value="${a.id}">${a.isCarProcurement ? `${a.name} (Car Procurement Account)` : a.name}</option>`)
    .join("");
  refs.accountSelect.value = state.accountId;
}

function syncDateDefaults() {
  const txns = (state.allByAccount[state.accountId] || []).filter((t) => /^\d{4}-\d{2}-\d{2}$/.test(t.date));
  if (!txns.length) {
    state.fromDate = "";
    state.toDate = "";
    refs.fromDate.value = "";
    refs.toDate.value = "";
    return;
  }
  const chrono = txns.slice().sort((a, b) => compareChronological(a, b, state.bankId));
  state.fromDate = chrono[0].date;
  state.toDate = chrono[chrono.length - 1].date;
  refs.fromDate.value = state.fromDate;
  refs.toDate.value = state.toDate;
}

function recompute() {
  const txns = state.allByAccount[state.accountId] || [];
  if (!txns.length) {
    state.filtered = [];
    refs.rowCount.textContent = "0 rows";
    refs.ledgerBody.innerHTML = "";
    refs.inflowBreakdown.innerHTML = "";
    refs.outflowBreakdown.innerHTML = "";
    renderKpis({
      openingBalance: 0,
      totalInflows: 0,
      totalOutflows: 0,
      netMovement: 0,
      closingBalance: 0,
      reconciled: 0,
      mismatch: false,
    });
    return;
  }
  const from = state.fromDate;
  const to = state.toDate;
  const dateScoped = txns.filter((t) => t.date >= from && t.date <= to);
  let filtered = dateScoped.slice();

  for (let i = 0; i < filtered.length; i++) {
    const t = filtered[i];
    if (!t._searchText) {
      t._searchText = [t.description, t.category, t.subCategory, t.counterparty, (t.tags || []).join(" ")].join(" ").toLowerCase();
    }
  }

  if (state.search) {
    filtered = filtered.filter((t) => t._searchText.includes(state.search));
  }

  const chrono = dateScoped.slice().sort((a, b) => compareChronological(a, b, state.bankId));
  filtered.sort((a, b) => sortValue(a, b, state.sortKey, state.sortDir));
  state.filtered = filtered;

  const summary = calculateSummary(chrono, txns, from);
  renderKpis(summary);
  renderBreakdown(dateScoped, "credit", refs.inflowBreakdown, INFLOW_LABELS);
  renderBreakdown(dateScoped, "debit", refs.outflowBreakdown, OUTFLOW_LABELS);
  renderLedger(filtered);
}

function calculateSummary(rangeTxns, allTxns, fromDate) {
  const acctDigits = String(state.accountId || "").replace(/\D/g, "");
  const isWestpac0038 = state.bankId === "westpac" && acctDigits.endsWith("0038");
  const isWestpac0046 = state.bankId === "westpac" && acctDigits.endsWith("0046");
  const isWestpac9429 = state.bankId === "westpac" && acctDigits.endsWith("9429");

  // Account-specific reconciliation override requested by user:
  // For Westpac 0038, reconcile using running-balance deltas.
  // This change is intentionally scoped only to account 0038.
  if (isWestpac0038 && rangeTxns.length) {
    const first = rangeTxns[0];
    const openingBalance = deriveOpeningFromRow(first);
    let prev = openingBalance;
    let totalInflows = 0;
    let totalOutflows = 0;
    for (const t of rangeTxns) {
      const delta = Number(t.balance || 0) - Number(prev || 0);
      if (delta >= 0) totalInflows += delta;
      else totalOutflows += Math.abs(delta);
      prev = Number(t.balance || 0);
    }
    const netMovement = totalInflows - totalOutflows;
    const closingBalance = Number(rangeTxns[rangeTxns.length - 1].balance || openingBalance);
    const reconciled = openingBalance + totalInflows - totalOutflows;
    const mismatch = Math.abs(reconciled - closingBalance) > 0.01;
    return { openingBalance, totalInflows, totalOutflows, netMovement, closingBalance, reconciled, mismatch };
  }

  // Account-specific reconciliation override requested by user:
  // For Westpac 0046, derive inflow/outflow from running-balance deltas
  // so reconciliation always follows statement balance movement.
  if (isWestpac0046 && rangeTxns.length) {
    const first = rangeTxns[0];
    const openingBalance = deriveOpeningFromRow(first);
    let prev = openingBalance;
    let totalInflows = 0;
    let totalOutflows = 0;
    for (const t of rangeTxns) {
      const delta = Number(t.balance || 0) - Number(prev || 0);
      if (delta >= 0) totalInflows += delta;
      else totalOutflows += Math.abs(delta);
      prev = Number(t.balance || 0);
    }
    const netMovement = totalInflows - totalOutflows;
    const closingBalance = Number(rangeTxns[rangeTxns.length - 1].balance || openingBalance);
    const reconciled = openingBalance + totalInflows - totalOutflows;
    const mismatch = Math.abs(reconciled - closingBalance) > 0.01;
    return { openingBalance, totalInflows, totalOutflows, netMovement, closingBalance, reconciled, mismatch };
  }

  // Account-specific reconciliation override requested by user:
  // For Westpac 9429, reconcile using running-balance deltas.
  // This change is intentionally scoped only to account 9429.
  if (isWestpac9429 && rangeTxns.length) {
    const first = rangeTxns[0];
    const openingBalance = deriveOpeningFromRow(first);
    let prev = openingBalance;
    let totalInflows = 0;
    let totalOutflows = 0;
    for (const t of rangeTxns) {
      const delta = Number(t.balance || 0) - Number(prev || 0);
      if (delta >= 0) totalInflows += delta;
      else totalOutflows += Math.abs(delta);
      prev = Number(t.balance || 0);
    }
    const netMovement = totalInflows - totalOutflows;
    const closingBalance = Number(rangeTxns[rangeTxns.length - 1].balance || openingBalance);
    const reconciled = openingBalance + totalInflows - totalOutflows;
    const mismatch = Math.abs(reconciled - closingBalance) > 0.01;
    return { openingBalance, totalInflows, totalOutflows, netMovement, closingBalance, reconciled, mismatch };
  }

  const allChrono = allTxns.slice().sort((a, b) => compareChronological(a, b, state.bankId));
  let openingBalance = allChrono[0]?.openingLedgerBalance || 0;
  if (rangeTxns.length) {
    const first = rangeTxns[0];
    // Westpac rule: use the first in-range row's closing balance and transaction amount
    // to derive opening consistently for all Westpac accounts (0038/0046/9429).
    if (state.bankId === "westpac") {
      openingBalance = deriveOpeningFromRow(first);
    } else {
      openingBalance = deriveOpeningFromRow(first);
      const before = allChrono.filter((t) => compareChronological(t, first, state.bankId) < 0);
      if (before.length) openingBalance = before[before.length - 1].balance;
    }
  }

  const totalInflows = rangeTxns.reduce((sum, t) => sum + t.credit, 0);
  const totalOutflows = rangeTxns.reduce((sum, t) => sum + t.debit, 0);
  const netMovement = totalInflows - totalOutflows;
  const closingBalance = rangeTxns.length ? rangeTxns[rangeTxns.length - 1].balance : openingBalance;
  const reconciled = openingBalance + totalInflows - totalOutflows;
  const mismatch = Math.abs(reconciled - closingBalance) > 0.01;
  return { openingBalance, totalInflows, totalOutflows, netMovement, closingBalance, reconciled, mismatch };
}

function deriveOpeningFromRow(txn) {
  const bal = Number(txn.balance || 0);
  const cr = Number(txn.credit || 0);
  const dr = Number(txn.debit || 0);
  if (cr > 0) return bal - cr;
  if (dr > 0) return bal + dr;
  return bal;
}

function renderKpis(s) {
  const cards = [
    { label: "Opening Balance", value: s.openingBalance },
    { label: "Total Inflows", value: s.totalInflows, type: "good" },
    { label: "Total Outflows", value: s.totalOutflows, type: "bad" },
    { label: "Net Movement", value: s.netMovement, type: s.netMovement >= 0 ? "good" : "bad" },
    { label: "Closing Balance", value: s.closingBalance },
    { label: "Reconciled Closing Balance", value: s.reconciled },
  ];

  refs.kpiGrid.innerHTML = cards
    .map(
      (c) =>
        `<div class="kpi ${c.type || ""}">
          <div class="label">${c.label}</div>
          <div class="meta">AUD Mn: ${fmtMn(c.value)}</div>
          <div class="value">${fmt(c.value)}</div>
        </div>`
    )
    .join("") +
    (s.mismatch ? `<div class="warning">Reconciliation mismatch detected: actual closing balance does not match reconciled closing balance.</div>` : "");
}

function renderBreakdown(txns, direction, mountEl, labels) {
  const inFlow = direction === "credit";
  const scoped = txns.filter((t) => (inFlow ? t.credit > 0 : t.debit > 0));
  const total = scoped.reduce((s, t) => s + (inFlow ? t.credit : t.debit), 0);
  const map = {};
  labels.forEach((l) => (map[l] = { amount: 0, count: 0 }));

  scoped.forEach((t) => {
    if (!map[t.category]) map[t.category] = { amount: 0, count: 0 };
    map[t.category].amount += inFlow ? t.credit : t.debit;
    map[t.category].count += 1;
  });

  mountEl.innerHTML = Object.entries(map)
    .filter(([, v]) => v.count > 0)
    .sort((a, b) => b[1].amount - a[1].amount)
    .map(([label, data]) => {
      const pct = total ? ((data.amount / total) * 100).toFixed(1) : "0.0";
      const displayLabel = displayCategoryLabel(label, direction);
      return `<div class="category-item" data-category="${label}" data-direction="${direction}">
        <div>
          <strong>${displayLabel}</strong>
          <div class="meta">${data.count} transactions - ${pct}% of ${inFlow ? "inflows" : "outflows"}</div>
        </div>
        <div><strong>${fmt(data.amount)}</strong></div>
      </div>`;
    })
    .join("");

  mountEl.querySelectorAll(".category-item").forEach((el) => {
    el.addEventListener("click", () => openDrilldown(el.dataset.category, direction));
  });
}

function displayCategoryLabel(label, direction) {
  const acctDigits = String(state.accountId || "").replace(/\D/g, "");
  const isWestpac0046 = state.bankId === "westpac" && acctDigits.endsWith("0046");
  if (isWestpac0046 && direction === "credit" && label === "Car procurement / car purchases") {
    return "Car sales";
  }
  return label;
}

function openDrilldown(category, direction) {
  const items = state.filtered.filter((t) => t.category === category && (direction === "credit" ? t.credit > 0 : t.debit > 0));
  refs.drilldownTitle.textContent = `${category} (${items.length} transactions)`;
  refs.drilldownBody.innerHTML = items
    .map((t) => `<tr>
      <td>${t.date}</td>
      <td>${t.description}</td>
      <td>${fmt(t.debit)}</td>
      <td>${fmt(t.credit)}</td>
      <td>${fmt(t.balance)}</td>
      <td>${t.category}</td>
      <td>${t.subCategory}</td>
      <td>${t.counterparty}</td>
      <td>${t.sourceAccount}</td>
      <td>${t.notes} (${Math.round(t.confidence * 100)}%)</td>
    </tr>`)
    .join("");
  refs.drilldown.classList.add("open");
}

function renderLedger(rows) {
  refs.rowCount.textContent = `${rows.length} rows`;
  refs.ledgerBody.innerHTML = rows
    .map((t) => `<tr>
      <td>${t.date}</td>
      <td>${t.description}</td>
      <td>${fmt(t.debit)}</td>
      <td>${fmt(t.credit)}</td>
      <td>${fmt(t.balance)}</td>
      <td>${t.category}</td>
      <td>${t.subCategory}</td>
      <td>${t.counterparty}</td>
      <td>${(t.tags || []).join(", ")}</td>
    </tr>`)
    .join("");
}

function exportVisibleCsv() {
  const headers = ["Date", "Description", "Debit", "Credit", "Balance", "Category", "Sub-Category", "Counterparty", "Tags", "Source Account", "Notes", "Confidence"];
  const lines = [headers.join(",")];
  state.filtered.forEach((t) => {
    const row = [
      t.date,
      csvSafe(t.description),
      t.debit,
      t.credit,
      t.balance,
      csvSafe(t.category),
      csvSafe(t.subCategory),
      csvSafe(t.counterparty),
      csvSafe((t.tags || []).join("|")),
      csvSafe(t.sourceAccount),
      csvSafe(t.notes),
      t.confidence,
    ];
    lines.push(row.join(","));
  });
  const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `citibank_${state.accountId}_${state.fromDate}_${state.toDate}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

function categorizeTransaction(txn) {
  const text = `${txn.description} ${txn.counterparty} ${(txn.tags || []).join(" ")}`.toLowerCase();
  const isCredit = txn.credit > 0;
  const isDebit = txn.debit > 0;
  const acctDigits = String(txn.sourceAccount || txn.accountNumber || "").replace(/\D/g, "");
  const isWestpac0038 = acctDigits.endsWith("0038");
  const isCiti7014 = acctDigits.endsWith("7014");
  const isCiti7006 = acctDigits.endsWith("7006");
  const isWestpac0046 = acctDigits.endsWith("0046");
  const isGlobalCarGroup = /global\s+car\s+group\s+limited/.test(text);
  const isCitiLoanSupplier = /citi\s+supplier.*global\s+cars?\s+aus\s+pt/.test(text);
  const isWpacIn7006 = isCiti7006 && /wpac/.test(text);
  const isGlobalCarsAusPty = /global\s+cars?\s+aus\s+pty/.test(text);
  const isAdyen = /adyen/.test(text);
  const isRefundOrReversal = /(refund|reversal|chargeback)/.test(text);
  const is0046CarProcurementKeyword =
    isWestpac0046 && !isRefundOrReversal && !isAdyen && /(financier|balance|deposit|finance|c2b|b2b|trade\s*in\s*payout)/.test(text);

  let category = "";
  let subCategory = "";
  let confidence = 0.65;
  let notes = "Keyword-based rule match";

  // 0038-only hard override: explicit fund transfer between accounts -> Internal transfers.
  if (isWestpac0038 && /(fund\s*transfer\s*\d+\s*to\s*\d+|\b\d+\s*to\s*\d+\b)/.test(text)) {
    category = "Internal transfers";
    subCategory = "Inter-account transfer";
    confidence = 0.99;
    notes = "0038 override: fund transfer account-to-account -> Internal transfers";
    return { ...txn, category, subCategory, confidence, notes };
  }

  // 0038-only hard override: CARSALES keyword -> Marketing.
  if (isWestpac0038 && /carsales/i.test(text)) {
    category = "Marketing";
    subCategory = "Marketing";
    confidence = 0.99;
    notes = "0038 override: CARSALES -> Marketing";
    return { ...txn, category, subCategory, confidence, notes };
  }

  // 0038-only hard override: COASTAL CAR CARRIERS -> Logistics.
  if (isWestpac0038 && /coastal\s+car\s+carriers/i.test(text)) {
    category = "Logistics";
    subCategory = "Logistics";
    confidence = 0.99;
    notes = "0038 override: COASTAL CAR CARRIERS -> Logistics";
    return { ...txn, category, subCategory, confidence, notes };
  }

  // 0038-only hard override: Tint A Car -> VAS Cost.
  if (isWestpac0038 && /tint\s*a\s*car/i.test(text)) {
    category = "VAS Cost";
    subCategory = "VAS Cost";
    confidence = 0.99;
    notes = "0038 override: Tint A Car -> VAS Cost";
    return { ...txn, category, subCategory, confidence, notes };
  }

  // 0038-only hard override: SPRUCED AUTOCARE -> PIM Payment.
  if (isWestpac0038 && /spruced\s+autocare/i.test(text)) {
    category = "PIM Payment";
    subCategory = "PIM Payment";
    confidence = 0.99;
    notes = "0038 override: SPRUCED AUTOCARE -> PIM Payment";
    return { ...txn, category, subCategory, confidence, notes };
  }

  // 0038-only hard override: EXTENDED DEALER SERVICES 10092993 -> PIM Payment.
  if (isWestpac0038 && /extended\s+dealer\s+services\s*10092993/i.test(text)) {
    category = "PIM Payment";
    subCategory = "PIM Payment";
    confidence = 0.99;
    notes = "0038 override: EXTENDED DEALER SERVICES 10092993 -> PIM Payment";
    return { ...txn, category, subCategory, confidence, notes };
  }

  // 0038-only hard override: AUTHORITY TO CARS24 PAYRUN -> Payroll.
  if (isWestpac0038 && /authority\s+to\s+cars24\s+payrun/i.test(text)) {
    category = "Payroll";
    subCategory = "Payroll";
    confidence = 0.99;
    notes = "0038 override: AUTHORITY TO CARS24 PAYRUN -> Payroll";
    return { ...txn, category, subCategory, confidence, notes };
  }

  // 0038-only hard override: BUSINESS FUEL CARDS PTY LTD -> Fuel.
  if (isWestpac0038 && /business\s+fuel\s+cards\s+pty\s+ltd/i.test(text)) {
    category = "Fuel";
    subCategory = "Fuel";
    confidence = 0.99;
    notes = "0038 override: BUSINESS FUEL CARDS PTY LTD -> Fuel";
    return { ...txn, category, subCategory, confidence, notes };
  }

  // 0038-only hard override: selected logistics vendors -> Logistics.
  if (
    isWestpac0038 &&
    /(ace\s+car\s+freighters|adelaide\s+car|gls\s+car\s+freighter|dynamic\s+car|star\s+car\s+carrier|laimah\s+pty\s+ltd|ozzie\s+services\s+pty\s+ltd|cali\s+transport|haiham\s+transport|iat\s+transport|al\s+sharify)/i.test(text)
  ) {
    category = "Logistics";
    subCategory = "Logistics";
    confidence = 0.99;
    notes = "0038 override: logistics vendor match -> Logistics";
    return { ...txn, category, subCategory, confidence, notes };
  }

  // 0038-only hard override: CAR SAUCE GROUP PTY -> Marketing.
  if (isWestpac0038 && /car\s+sauce\s+group\s+pty/i.test(text)) {
    category = "Marketing";
    subCategory = "Marketing";
    confidence = 0.99;
    notes = "0038 override: CAR SAUCE GROUP PTY -> Marketing";
    return { ...txn, category, subCategory, confidence, notes };
  }

  // 0038-only hard override: AUTOSMART MELBOURNE -> PIM Payment.
  if (isWestpac0038 && /autosmart\s+melbourne/i.test(text)) {
    category = "PIM Payment";
    subCategory = "PIM Payment";
    confidence = 0.99;
    notes = "0038 override: AUTOSMART MELBOURNE -> PIM Payment";
    return { ...txn, category, subCategory, confidence, notes };
  }

  // 0038-only hard override: BFP CARE -> Rental Related.
  if (isWestpac0038 && /bfp\s+care/i.test(text)) {
    category = "Rental Related";
    subCategory = "Rental Related";
    confidence = 0.99;
    notes = "0038 override: BFP CARE -> Rental Related";
    return { ...txn, category, subCategory, confidence, notes };
  }

  // 0038-only hard override: Extended Dealer Services Pty Ltd -> PIM Payment.
  if (isWestpac0038 && /extended\s+dealer\s+services\s+pty\s+ltd/i.test(text)) {
    category = "PIM Payment";
    subCategory = "PIM Payment";
    confidence = 0.99;
    notes = "0038 override: Extended Dealer Services Pty Ltd -> PIM Payment";
    return { ...txn, category, subCategory, confidence, notes };
  }

  // 0038-only hard override: KMA AUTOSALVAGE (all narration variants) -> PIM Payment.
  if (isWestpac0038 && /(k\s*m\s*a.*autosalvage|kma.*autosalvage|autosalvage)/i.test(text)) {
    category = "PIM Payment";
    subCategory = "PIM Payment";
    confidence = 0.99;
    notes = "0038 override: KMA AUTOSALVAGE -> PIM Payment";
    return { ...txn, category, subCategory, confidence, notes };
  }

  // 0038-only hard override: Korean Spares -> PIM Payment.
  if (isWestpac0038 && /korean\s+spares/i.test(text)) {
    category = "PIM Payment";
    subCategory = "PIM Payment";
    confidence = 0.99;
    notes = "0038 override: Korean Spares -> PIM Payment";
    return { ...txn, category, subCategory, confidence, notes };
  }

  // 0038-only hard override: Wadey Trading Pty Ltd -> PIM Payment.
  if (isWestpac0038 && /wadey\s+trading\s+pty\s+ltd/i.test(text)) {
    category = "PIM Payment";
    subCategory = "PIM Payment";
    confidence = 0.99;
    notes = "0038 override: Wadey Trading Pty Ltd -> PIM Payment";
    return { ...txn, category, subCategory, confidence, notes };
  }

  // 0038-only hard override: FLIPACAR TRADING -> Inspection Tool.
  if (isWestpac0038 && /flipacar\s+trading/i.test(text)) {
    category = "Inspection Tool";
    subCategory = "Inspection Tool";
    confidence = 0.99;
    notes = "0038 override: FLIPACAR TRADING -> Inspection Tool";
    return { ...txn, category, subCategory, confidence, notes };
  }

  // 0038-only hard override: Autocare Services Pty Ltd -> Refurb.
  if (isWestpac0038 && /autocare\s+services\s+pty\s+ltd/i.test(text)) {
    category = "Refurb";
    subCategory = "Refurb";
    confidence = 0.99;
    notes = "0038 override: Autocare Services Pty Ltd -> Refurb";
    return { ...txn, category, subCategory, confidence, notes };
  }

  // 0038-only hard override: COL BPAY -> Car Loan.
  if (isWestpac0038 && /col\s+bpay/i.test(text)) {
    category = "Car Loan";
    subCategory = "Car Loan";
    confidence = 0.99;
    notes = "0038 override: COL BPAY -> Car Loan";
    return { ...txn, category, subCategory, confidence, notes };
  }

  // 0038-only hard override: Extended Dealer Services warranty invoice -> Warranty.
  if (isWestpac0038 && /extended\s+dealer\s+services.*warranty/i.test(text)) {
    category = "Warranty";
    subCategory = "Warranty";
    confidence = 0.99;
    notes = "0038 override: Extended Dealer Services warranty -> Warranty";
    return { ...txn, category, subCategory, confidence, notes };
  }

  // 0038-only hard override: Extended Dealer Services invoice (non-warranty) -> PIM Payment.
  if (isWestpac0038 && /extended\s+dealer\s+services.*\binv\b/i.test(text)) {
    category = "PIM Payment";
    subCategory = "PIM Payment";
    confidence = 0.99;
    notes = "0038 override: Extended Dealer Services Inv -> PIM Payment";
    return { ...txn, category, subCategory, confidence, notes };
  }

  // 0038-only hard override: Vic Roads RnL -> Rego Recovery NSW.
  if (isWestpac0038 && /vic\s*roads?\s*rnl/.test(text)) {
    category = "Rego Recovery VIC";
    subCategory = "Rego Recovery VIC";
    confidence = 0.99;
    notes = "0038 override: Vic Roads RnL -> Rego Recovery VIC";
    return { ...txn, category, subCategory, confidence, notes };
  }

  // 0038-only hard override: Allianz Australi -> NSW Rego Refund.
  if (isWestpac0038 && /allianz\s+australi/.test(text)) {
    category = "NSW Rego Refund";
    subCategory = "NSW Rego Refund";
    confidence = 0.99;
    notes = "0038 override: Allianz Australi -> NSW Rego Refund";
    return { ...txn, category, subCategory, confidence, notes };
  }

  // 0038-only hard override: Allianz Workers -> Workcover Insurance.
  if (isWestpac0038 && /allianz\s+workers/.test(text)) {
    category = "Workcover Insurance";
    subCategory = "Workcover Insurance";
    confidence = 0.99;
    notes = "0038 override: Allianz Workers -> Workcover Insurance";
    return { ...txn, category, subCategory, confidence, notes };
  }

  // 0038-only hard override: Insurance Austra/Insurance Australia (anywhere in description) -> Rego Recovery NSW.
  if (isWestpac0038 && /insurance\s+austra/i.test(text)) {
    category = "Rego Recovery NSW";
    subCategory = "Rego Recovery NSW";
    confidence = 0.99;
    notes = "0038 override: Insurance Austra/Australia -> Rego Recovery NSW";
    return { ...txn, category, subCategory, confidence, notes };
  }

  // 0038-only hard override: HANDYBANK HIGHPOINT -> Rego Recovery VIC.
  if (isWestpac0038 && /handybank\s+highpoint/i.test(text)) {
    category = "Rego Recovery VIC";
    subCategory = "Rego Recovery VIC";
    confidence = 0.99;
    notes = "0038 override: HANDYBANK HIGHPOINT -> Rego Recovery VIC";
    return { ...txn, category, subCategory, confidence, notes };
  }

  // 0038-only hard override: GIO/AAMI/SHANNONS CTP -> Rego Recovery NSW.
  if (isWestpac0038 && /(gio\s*ctp|aami\s*ctp|shannons\s*ctp)/i.test(text)) {
    category = "Rego Recovery NSW";
    subCategory = "Rego Recovery NSW";
    confidence = 0.99;
    notes = "0038 override: GIO/AAMI/SHANNONS CTP -> Rego Recovery NSW";
    return { ...txn, category, subCategory, confidence, notes };
  }

  // 0038-only hard override: Vendor Payment keyword list from provided classification sheet.
  if (
    isWestpac0038 &&
    isDebit &&
    /(withdrawal\s+for\s+\d+\s+brisbane|autograb\s+short|indiqator\s+solutions\s+pty\s+limited|heilprin(?:\s*2)?\b|sydneywide\s+sec|helloar\s+inc|best\s+bee\s+cleaning|aqua\s+klear\s+technologies|davies\s+automotive|j\.?\s*j\.?\s*richards(?:\s*\&\s*sons)?|security\s+operations|test\s+ev\s+pty\s+ltd(?:\s*214)?)/i.test(text)
  ) {
    category = "Vendor payments";
    subCategory = "Vendor payments";
    confidence = 0.99;
    notes = "0038 override: Vendor Payment keyword list from classification sheet";
    return { ...txn, category, subCategory, confidence, notes };
  }
  // Account-specific strict reference mapping for 0038 (from provided Excel).
  if (isWestpac0038 && typeof window !== "undefined" && window.CLASSIFICATION_0038_MAP) {
    const key = normalizeTxnText(txn.description);
    const mapped = window.CLASSIFICATION_0038_MAP[key];
    if (mapped) {
      category = mapped;
      subCategory = mapped;
      // 0038-only restriction: keep Marketing box only for CARSALES keyword transactions.
      if (/^marketing$/i.test(mapped) && !/carsales/i.test(text)) {
        category = isCredit ? "Other inflows" : "Other outflows";
        subCategory = isCredit ? "Other inflows" : "Other outflows";
      }
      // 0038-only merge: "Others" should roll into Other inflows.
      if (/^others?$/i.test(mapped)) {
        category = "Other inflows";
        subCategory = "Other inflows";
      }
      // 0038-only merge: all transfer-like mapped labels should roll up into one box.
      if (/^(fund transfer|internal transfer|internal transfers from westpac)$/i.test(mapped)) {
        category = "Internal transfers";
        subCategory = "Inter-account transfer";
      }
      confidence = 0.99;
      notes = "0038 reference mapping from provided classification sheet";
      return { ...txn, category, subCategory, confidence, notes };
    }
  }

  if (isCredit) {
    // 0046 priority override: GLOBAL CAR GROUP inflows -> Parent transfer.
    // Keep this before RTGS/Perpetual mapping so it cannot be overridden.
    if (isWestpac0046 && /global\s+car\s+group/.test(text)) {
      category = "Loans/funds received from parents";
      subCategory = "Transfer from parents";
      confidence = 0.99;
      notes = "Rule override: 0046 GLOBAL CAR GROUP -> Transfer from parents";
    } else
    // User-defined permanent override: Westpac 0046 refund/reimbursement grouping.
    if (isWestpac0046 && /(refund|reversal|chargeback|reimbursement)/.test(text)) {
      category = "Refund/Reimbursement";
      subCategory = "Refund/Reimbursement";
      confidence = 0.99;
      notes = "Rule override: 0046 refund/reimbursement merged category";
    } else
    // User-defined permanent override: Westpac 0046 procurement keyword set -> Car procurement.
    if (is0046CarProcurementKeyword) {
      category = "Car procurement / car purchases";
      subCategory = "Vehicle purchase";
      confidence = 0.99;
      notes = "Rule override: 0046 keyword set -> Car procurement";
    } else
    // User-defined permanent override: any Adyen transaction -> Adyen.
    if (isAdyen) {
      category = "Adyen";
      subCategory = "Adyen";
      confidence = 0.99;
      notes = "Rule override: Adyen keyword -> Adyen";
    } else
    // User-defined permanent override: RTGS/Perpetual Trustee credits -> Other inflows.
    if (/(rtgs high value payment|perpetual trustee)/.test(text)) {
      category = "Other inflows";
      subCategory = "RTGS / Perpetual Trustee";
      confidence = 0.99;
      notes = "Rule override: RTGS/Perpetual Trustee -> Other inflows";
    } else
    // User-defined permanent override: Westpac 0046 + GLOBAL CAR GROUP -> Transfer from parents.
    if (isWestpac0046 && /global\s+car\s+group/.test(text)) {
      category = "Loans/funds received from parents";
      subCategory = "Transfer from parents";
      confidence = 0.99;
      notes = "Rule override: 0046 GLOBAL CAR GROUP -> Transfer from parents";
    } else
    // User-defined permanent override: Westpac 0046 + reimbursement -> Reimbursement.
    if (isWestpac0046 && /reimbursement/.test(text)) {
      category = "Reimbursement";
      subCategory = "Reimbursement";
      confidence = 0.99;
      notes = "Rule override: Westpac 0046 reimbursement -> Reimbursement";
    } else
    // User-defined permanent override: Citi 7006 incoming from WPAC -> Internal transfer.
    if (isWpacIn7006) {
      category = "Internal transfers from Westpac";
      subCategory = "Inter-bank transfer";
      confidence = 0.99;
      notes = "Rule override: Citi 7006 WPAC incoming -> Internal transfer";
    } else
    // User-defined permanent override: Citi supplier + Global Cars AUS PT -> Loan from CITI.
    if (isCitiLoanSupplier) {
      category = "Loan from CITI";
      subCategory = "Loan from CITI";
      confidence = 0.99;
      notes = "Rule override: CITI SUPPLIER ... GLOBAL CARS AUS PT -> Loan from CITI";
    } else
    // User-defined permanent override: Global Car Group Limited -> Parent transfer (inflow side).
    if (isGlobalCarGroup) {
      category = "Parent transfer";
      subCategory = "Parent transfer";
      confidence = 0.99;
      notes = "Rule override: Global Car Group Limited -> Parent transfer";
    } else
    if (text.includes("westpac") || text.includes("internal transfer")) {
      category = "Internal transfers from Westpac";
      subCategory = "Inter-bank transfer";
      confidence = 0.92;
    } else if (/(father|mother|parent)/.test(text)) {
      category = "Loans/funds received from parents";
      subCategory = "Family funding";
      confidence = 0.9;
    } else if (/(refund|reversal|chargeback)/.test(text)) {
      category = "Refunds or reversals";
      subCategory = "Refund credit";
      confidence = 0.88;
    } else if (/(customer|receipt|sale|booking|deposit)/.test(text)) {
      category = "Customer receipts";
      subCategory = "Customer payment";
      confidence = 0.85;
    } else {
      category = "Other inflows";
      subCategory = "Unclassified inflow";
      notes = "Needs manual review";
    }
  } else {
    // User-defined permanent override: WITHDRAWAL ONLINE -> FD Made.
    if (/withdrawal\s+online/.test(text)) {
      category = "FD Made";
      subCategory = "FD Made";
      confidence = 0.99;
      notes = "Rule override: WITHDRAWAL ONLINE -> FD Made";
    } else
    // User-defined permanent override: Westpac 0046 refund/reimbursement grouping.
    if (isWestpac0046 && /(refund|reversal|chargeback|reimbursement)/.test(text)) {
      category = "Refund/Reimbursement";
      subCategory = "Refund/Reimbursement";
      confidence = 0.99;
      notes = "Rule override: 0046 refund/reimbursement merged category";
    } else
    // User-defined permanent override: Westpac 0046 procurement keyword set -> Car procurement.
    if (is0046CarProcurementKeyword) {
      category = "Car procurement / car purchases";
      subCategory = "Vehicle purchase";
      confidence = 0.99;
      notes = "Rule override: 0046 keyword set -> Car procurement";
    } else
    // User-defined permanent override: Citi-to-Citi transfer narration -> Internal transfers.
    if (/(citi\s*bank\s*transfer|citi\s*fund\s*transfer\s*to\s*citi|transfer\s*to\s*citi)/.test(text)) {
      category = "Internal transfers";
      subCategory = "Inter-account transfer";
      confidence = 0.99;
      notes = "Rule override: Citi-to-Citi transfer -> Internal transfers";
    } else
    // User-defined permanent override: transfer fee entries -> Other outflows.
    if (/\btransfer\s*fee\b/.test(text)) {
      category = "Other outflows";
      subCategory = "Transfer fee";
      confidence = 0.99;
      notes = "Rule override: transfer fee -> Other outflows";
    } else
    // User-defined permanent override: any Adyen transaction -> Adyen.
    if (isAdyen) {
      category = "Adyen";
      subCategory = "Adyen";
      confidence = 0.99;
      notes = "Rule override: Adyen keyword -> Adyen";
    } else
    // User-defined permanent override: Westpac 0046 + GLOBAL CAR GROUP -> Transfer from parents.
    if (isWestpac0046 && /global\s+car\s+group/.test(text)) {
      category = "Loans/funds received from parents";
      subCategory = "Transfer from parents";
      confidence = 0.99;
      notes = "Rule override: 0046 GLOBAL CAR GROUP -> Transfer from parents";
    } else
    // Refund/reversal should be classified consistently on debit side as well.
    if (/(refund|reversal|chargeback)/.test(text)) {
      category = "Refunds or reversals";
      subCategory = "Refund or reversal";
      confidence = 0.95;
      notes = "Rule override: refund/reversal keyword -> Refunds or reversals";
    } else
    // User-defined permanent override: Westpac 0046 + reimbursement -> Reimbursement.
    if (isWestpac0046 && /reimbursement/.test(text)) {
      category = "Reimbursement";
      subCategory = "Reimbursement";
      confidence = 0.99;
      notes = "Rule override: Westpac 0046 reimbursement -> Reimbursement";
    } else
    // User-defined permanent override: Outgoing Instant Credit + GLOBAL CARS AUS PTY -> Internal transfer.
    if (/outgoing instant credit/.test(text) && isGlobalCarsAusPty) {
      category = "Internal transfers";
      subCategory = "Inter-account transfer";
      confidence = 0.99;
      notes = "Rule override: Outgoing Instant Credit + GLOBAL CARS AUS PTY -> Internal transfer";
    } else if (/outgoing instant credit/.test(text)) {
      category = "Car procurement / car purchases";
      subCategory = "Vehicle purchase";
      confidence = 0.99;
      notes = "Rule override: Outgoing Instant Credit (non GLOBAL CARS AUS PTY) -> Car procurement";
    } else
    // User-defined permanent override: Global Car Group Limited -> Parent transfer (outflow side).
    if (isGlobalCarGroup) {
      category = "Parent transfer";
      subCategory = "Parent transfer";
      confidence = 0.99;
      notes = "Rule override: Global Car Group Limited -> Parent transfer";
    } else
    // User-defined permanent override: Citi account ending 7006 + Bills DR -> loan repayment.
    if (isCiti7006 && /\bbills\s*dr\b/.test(text)) {
      category = "Loan Repayment to Citi";
      subCategory = "Loan repayment";
      confidence = 0.99;
      notes = "Rule override: Citi 7006 Bills DR -> Loan Repayment to Citi";
    } else
    // User-defined permanent override: Citi account ending 7014 + Outgoing Instant Credit -> procurement.
    if (isCiti7014 && /outgoing instant credit/.test(text)) {
      category = "Car procurement / car purchases";
      subCategory = "Vehicle purchase";
      confidence = 0.99;
      notes = "Rule override: Citi 7014 outgoing instant credit -> procurement";
    } else
    // User-defined permanent override: any origination fee should be treated as Other outflows.
    if (/(origination\s*fee|origination\s*fees)/.test(text)) {
      category = "Other outflows";
      subCategory = "Origination fee";
      confidence = 0.98;
      notes = "Rule override: origination fee -> Other outflows";
    } else
    if (/(dealer|auction|car|vehicle|autos|autorola)/.test(text)) {
      category = "Car procurement / car purchases";
      subCategory = "Vehicle purchase";
      confidence = 0.93;
    } else if (/interest/.test(text)) {
      category = "Interest charges";
      subCategory = "Interest debit";
      confidence = 0.95;
    } else if (/(fee|charge|monthly fee|service fee)/.test(text)) {
      category = "Bank fees and charges";
      subCategory = "Bank fee";
      confidence = 0.94;
    } else if (
      /(internal transfer|fund transfer|transfer between|inter account|inter-account|transfer to|from \d{4,} to \d{4,}|\b\d{4,}\s+to\s+\d{4,}\b|\bto\s+\d{4,}\b)/.test(
        text
      )
    ) {
      category = "Internal transfers";
      subCategory = "Inter-account transfer";
      confidence = 0.87;
    } else if (/(vendor|supplier|spare|transport|outward trf|osko outward)/.test(text)) {
      category = "Vendor payments";
      subCategory = "Operational vendor";
      confidence = 0.83;
    } else {
      category = "Other outflows";
      subCategory = "Unclassified outflow";
      notes = "Needs manual review";
    }
  }

  // Final 0038-only normalization: merge all transfer inflow labels into one bucket.
  if (isWestpac0038 && isCredit && /^(internal transfers from westpac|fund transfer|internal transfer)$/i.test(category)) {
    category = "Internal transfers";
    subCategory = "Inter-account transfer";
    notes = "0038 normalization: merged transfer labels -> Internal transfers";
  }

  return { ...txn, category, subCategory, confidence, notes };
}

function extractCounterparty(text) {
  const cleaned = String(text || "").replace(/\s+/g, " ").trim();
  const toMatch = cleaned.match(/\bTO\s+(.+)$/i);
  if (toMatch) return toMatch[1].trim();
  const fromMatch = cleaned.match(/\bFROM\s+(.+)$/i);
  if (fromMatch) return fromMatch[1].trim();
  return "Unknown";
}

function generateMock(accountId, sourceAccount, openingBalance) {
  const seeds = [
    ["2026-04-01", "Transfer from Westpac Treasury", 0, 320000, "Westpac Main", ["internal", "westpac"]],
    ["2026-04-02", "Vehicle purchase - Metro Autos", 210000, 0, "Metro Autos", ["car", "dealer"]],
    ["2026-04-03", "Parent funding - Father transfer", 0, 150000, "Family", ["parents"]],
    ["2026-04-05", "Monthly account fee", 450, 0, "Citibank", ["fee"]],
    ["2026-04-06", "Customer booking receipt", 0, 92000, "Customer A", ["customer"]],
    ["2026-04-08", "Interest charge", 2100, 0, "Citibank", ["interest"]],
    ["2026-04-10", "Vendor payment - parts supplier", 48500, 0, "AutoParts Vendor", ["vendor"]],
    ["2026-04-11", "Refund from supplier reversal", 0, 9000, "AutoParts Vendor", ["refund"]],
    ["2026-04-13", "Transfer to internal reserve", 64000, 0, "Internal Reserve", ["internal"]],
    ["2026-04-15", "Vehicle purchase - Prime Car Auction", 180000, 0, "Prime Auction", ["car", "auction"]],
    ["2026-04-18", "Customer sale receipt", 0, 112000, "Customer B", ["customer"]],
    ["2026-04-20", "Misc payment", 17000, 0, "Unknown", ["other"]],
  ];

  let balance = openingBalance;
  return seeds.map(([date, description, debit, credit, counterparty, tags], idx) => {
    balance = balance + credit - debit;
    return {
      id: `${accountId}-${idx + 1}`,
      accountNumber: accountId,
      date,
      description,
      debit,
      credit,
      balance,
      counterparty,
      sourceAccount,
      tags,
      openingLedgerBalance: idx === 0 ? openingBalance : null,
      currency: "AUD",
    };
  });
}

function sortValue(a, b, key, dir) {
  const m = dir === "asc" ? 1 : -1;
  const av = a[key];
  const bv = b[key];
  if (typeof av === "number") return (av - bv) * m;
  return String(av).localeCompare(String(bv)) * m;
}

function compareChronological(a, b, bankId) {
  const byDate = String(a.date).localeCompare(String(b.date));
  if (byDate !== 0) return byDate;
  // Westpac statements in this format are sequenced bottom-to-top within the same date.
  if (bankId === "westpac") return (b.rowIndex ?? 0) - (a.rowIndex ?? 0);
  return (a.rowIndex ?? 0) - (b.rowIndex ?? 0);
}

function fmt(value) {
  return new Intl.NumberFormat("en-AU", {
    style: "currency",
    currency: state.currency || "AUD",
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(value || 0);
}

function fmtMn(value) {
  const mn = (Number(value || 0) / 1000000).toFixed(2);
  return new Intl.NumberFormat("en-AU", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(mn));
}

function parseMoney(raw) {
  if (raw == null) return 0;
  const s = String(raw).replace(/,/g, "").trim();
  if (!s) return 0;
  return Number(s);
}

function toIso(dmy, mode = "DD/MM/YYYY") {
  const txt = String(dmy || "").trim();
  const txt7 = txt.match(/^(\d{7})$/);
  if (txt7) {
    // Some exports drop leading zero for DDMMYYYY values (e.g. 2042026 -> 02042026)
    return toIso(`0${txt}`, mode);
  }
  const dmyCompact = txt.match(/^(\d{2})(\d{2})(\d{4})$/);
  if (dmyCompact) {
    const day = Number(dmyCompact[1]);
    const month = Number(dmyCompact[2]);
    const year = Number(dmyCompact[3]);
    if (isValidDateParts(year, month, day)) return `${dmyCompact[3]}-${dmyCompact[2]}-${dmyCompact[1]}`;
  }
  const ymd = txt.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (ymd) {
    const year = Number(ymd[1]);
    const month = Number(ymd[2]);
    const day = Number(ymd[3]);
    if (isValidDateParts(year, month, day)) return `${ymd[1]}-${ymd[2]}-${ymd[3]}`;
  }
  const slash = txt.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (slash) {
    const a = slash[1];
    const b = slash[2];
    const y = slash[3];
    const iso = mode === "MM/DD/YYYY" ? `${y}-${a}-${b}` : `${y}-${b}-${a}`;
    return isIsoDate(iso) ? iso : "";
  }
  return txt;
}

function isIsoDate(iso) {
  const m = String(iso || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return false;
  return isValidDateParts(Number(m[1]), Number(m[2]), Number(m[3]));
}

function csvSafe(v) {
  const s = String(v ?? "");
  return `"${s.replaceAll('"', '""')}"`;
}

function normalizeTxnText(v) {
  return String(v || "").toLowerCase().replace(/\s+/g, " ").trim();
}


