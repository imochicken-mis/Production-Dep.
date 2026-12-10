// ===================================================================
// Production System — Google Apps Script backend
// KPI Daily Email Alerts + Reply Recorder
// ===================================================================
// SPEED-UP CHANGES (everything else is unchanged):
//   1. Server-side read cache (CacheService) for `list` requests,
//      auto-invalidated after every append / update / delete.
//   2. openById() results are reused within one execution, and
//      mappings with an empty sourceId no longer attempt openById('').
// ===================================================================

// Leave `from` blank to use the spreadsheet owner's email.
const EMAIL_SENDER = {
  from: '',
  name: 'Production System',
  replyTo: ''
};

// ===================================================================
// READ CACHE (speed-up)
// ===================================================================
const CACHE_TTL_SEC_ = 120;                    // how long a cached sheet is reused
const CACHE_CHUNK_ = 30000;                    // chars per cache entry (limit is 100KB)
const NO_CACHE_SHEETS_ = { 'Users': true };    // never cache the login sheet
const _ssMemo_ = {};                           // spreadsheet objects per execution

function openSS_(id) {
  return _ssMemo_[id] || (_ssMemo_[id] = SpreadsheetApp.openById(id));
}

// A "version" stamp is part of every cache key. Bumping it makes all
// previously cached sheets unreachable (= instant invalidation).
function cacheVersion_() {
  const cache = CacheService.getScriptCache();
  let v = cache.get('ver');
  if (!v) {
    v = String(Date.now());
    cache.put('ver', v, 21600);
  }
  return v;
}

function bumpCacheVersion_() {
  CacheService.getScriptCache().put('ver', String(Date.now()), 21600);
}

function getSheetDataCached_(sheetName) {
  if (NO_CACHE_SHEETS_[sheetName]) return getSheetData_(getSheet_(sheetName));

  const cache = CacheService.getScriptCache();
  const base = 'sd:' + cacheVersion_() + ':' + sheetName;

  // Try cache
  const n = Number(cache.get(base + ':n'));
  if (n > 0) {
    const keys = [];
    for (let i = 0; i < n; i++) keys.push(base + ':' + i);
    const parts = cache.getAll(keys);
    if (keys.every(k => parts[k] != null)) {
      return JSON.parse(keys.map(k => parts[k]).join(''));
    }
  }

  // Cache miss → read from the sheet, then store
  const data = getSheetData_(getSheet_(sheetName));
  try {
    const json = JSON.stringify(data);
    const put = {};
    let count = 0;
    for (let i = 0; i < json.length; i += CACHE_CHUNK_) {
      put[base + ':' + count++] = json.substring(i, i + CACHE_CHUNK_);
    }
    put[base + ':n'] = String(count);
    cache.putAll(put, CACHE_TTL_SEC_);
  } catch (err) {
    console.warn('[cache] skipped for ' + sheetName + ': ' + err.message);
  }
  return data;
}

// ===================================================================
// SHEET NAME MAP — target tab name → { sourceId, sourceSheet }
// ===================================================================
const SHEET_SOURCE_MAP_ = {
  'SlaughteredBird':                { sourceId: '1WoV7UQc-N4IaJTaCQ9u431jmfFefGjs7p4Ls0wwncF4', sourceSheet: 'SlaughteredBird' },
  'Birds_Unloading':                { sourceId: '1WoV7UQc-N4IaJTaCQ9u431jmfFefGjs7p4Ls0wwncF4', sourceSheet: 'LoadingUnloadingTime' },
  'DailyTarget':                    { sourceId: '1WoV7UQc-N4IaJTaCQ9u431jmfFefGjs7p4Ls0wwncF4', sourceSheet: 'Daily Target' },
  'DataPackingGiblet':              { sourceId: '1WoV7UQc-N4IaJTaCQ9u431jmfFefGjs7p4Ls0wwncF4', sourceSheet: 'Data_Packing_Giblet' },
  'DataFBPProduction':              { sourceId: '1WoV7UQc-N4IaJTaCQ9u431jmfFefGjs7p4Ls0wwncF4', sourceSheet: 'Data_FBP_Production' },
  'DataEasyProduction':             { sourceId: '1WoV7UQc-N4IaJTaCQ9u431jmfFefGjs7p4Ls0wwncF4', sourceSheet: 'Data_Easy_Production' },
  'DataLBSummary':                  { sourceId: '1WoV7UQc-N4IaJTaCQ9u431jmfFefGjs7p4Ls0wwncF4', sourceSheet: 'Data_LB_Summary' },
  'MasterItems':                    { sourceId: '1WoV7UQc-N4IaJTaCQ9u431jmfFefGjs7p4Ls0wwncF4', sourceSheet: 'Master_Items' },
  'MasterLocations':                { sourceId: '1WoV7UQc-N4IaJTaCQ9u431jmfFefGjs7p4Ls0wwncF4', sourceSheet: 'Master_Locations' },
  'MasterItemsEasy':                { sourceId: '1WoV7UQc-N4IaJTaCQ9u431jmfFefGjs7p4Ls0wwncF4', sourceSheet: 'Master_Items_Easy' },
  'MasterConsumableLB':             { sourceId: '1WoV7UQc-N4IaJTaCQ9u431jmfFefGjs7p4Ls0wwncF4', sourceSheet: 'Master_Consumable_LB' },
  'MasterConsumableEV':             { sourceId: '1WoV7UQc-N4IaJTaCQ9u431jmfFefGjs7p4Ls0wwncF4', sourceSheet: 'Master_Consumable_EV' },
  'MasterConsumableFBP':            { sourceId: '1WoV7UQc-N4IaJTaCQ9u431jmfFefGjs7p4Ls0wwncF4', sourceSheet: 'Master_Consumable_FBP' },
  'MasterConsumablePacking':        { sourceId: '1WoV7UQc-N4IaJTaCQ9u431jmfFefGjs7p4Ls0wwncF4', sourceSheet: 'Master_Consumable_Packing' },
  'MasterConsumablePacking2':       { sourceId: '1WoV7UQc-N4IaJTaCQ9u431jmfFefGjs7p4Ls0wwncF4', sourceSheet: 'Master_Consumable_Packing2' },
  'MasterConsumableEasy':           { sourceId: '1WoV7UQc-N4IaJTaCQ9u431jmfFefGjs7p4Ls0wwncF4', sourceSheet: 'Master_Consumable_Easy' },
  'Sheet32':                        { sourceId: '1WoV7UQc-N4IaJTaCQ9u431jmfFefGjs7p4Ls0wwncF4', sourceSheet: 'Sheet32' },
  'DataLBRendering':                { sourceId: '1WoV7UQc-N4IaJTaCQ9u431jmfFefGjs7p4Ls0wwncF4', sourceSheet: 'Data_LB_Rendering' },
  'DataLBConsumable':               { sourceId: '1WoV7UQc-N4IaJTaCQ9u431jmfFefGjs7p4Ls0wwncF4', sourceSheet: 'Data_LB_Consumable' },
  'DataEVConsumable':               { sourceId: '1WoV7UQc-N4IaJTaCQ9u431jmfFefGjs7p4Ls0wwncF4', sourceSheet: 'Data_EV_Consumable' },
  'DataFBPConsumable':              { sourceId: '1WoV7UQc-N4IaJTaCQ9u431jmfFefGjs7p4Ls0wwncF4', sourceSheet: 'Data_FBP_Consumable' },
  'DataPackingConsumable':          { sourceId: '1WoV7UQc-N4IaJTaCQ9u431jmfFefGjs7p4Ls0wwncF4', sourceSheet: 'Data_Packing_Consumable' },
  'DataPacking2Consumable':         { sourceId: '1WoV7UQc-N4IaJTaCQ9u431jmfFefGjs7p4Ls0wwncF4', sourceSheet: 'Data_Packing2_Consumable' },
  'DataEasyConsumable':             { sourceId: '1WoV7UQc-N4IaJTaCQ9u431jmfFefGjs7p4Ls0wwncF4', sourceSheet: 'Data_Easy_Consumable' },
  'DataPackingChillWeight':         { sourceId: '1WoV7UQc-N4IaJTaCQ9u431jmfFefGjs7p4Ls0wwncF4', sourceSheet: 'Data_Packing_ChillWeight' },
  'DataPackingBlastFreezerTime':    { sourceId: '1WoV7UQc-N4IaJTaCQ9u431jmfFefGjs7p4Ls0wwncF4', sourceSheet: 'Data_Packing_BlastFreezerTime' },
  'DataEasyMaterial':               { sourceId: '1WoV7UQc-N4IaJTaCQ9u431jmfFefGjs7p4Ls0wwncF4', sourceSheet: 'Data_Easy_Material' },
  'Sales_Target':                   { sourceId: '1TWSwwcEElojBnoqY_hPllfb3l9xn1_9ed4Xy4FQdq98', sourceSheet: 'Req_Report' },
  'DataProductionBirdReq':          { sourceId: '1WoV7UQc-N4IaJTaCQ9u431jmfFefGjs7p4Ls0wwncF4', sourceSheet: 'Daily Requirement' },
  'Master_Weight_Ranges':           { sourceId: '', sourceSheet: 'Master_Weight_Ranges' },
  'DataProductionStock2':           { sourceId: '1WoV7UQc-N4IaJTaCQ9u431jmfFefGjs7p4Ls0wwncF4', sourceSheet: 'Data_Production_Stock' },
  'CopyofDataEasyMaterial':         { sourceId: '1WoV7UQc-N4IaJTaCQ9u431jmfFefGjs7p4Ls0wwncF4', sourceSheet: 'Copy of Data_Easy_Material' },
  'DataProductionStock':            { sourceId: '1WoV7UQc-N4IaJTaCQ9u431jmfFefGjs7p4Ls0wwncF4', sourceSheet: 'Daily Opening Stock' },
  'DataInputRecords':               { sourceId: '1WoV7UQc-N4IaJTaCQ9u431jmfFefGjs7p4Ls0wwncF4', sourceSheet: 'Data Input Records' },
  'Deleted_Data_LB_Summary':        { sourceId: '1WoV7UQc-N4IaJTaCQ9u431jmfFefGjs7p4Ls0wwncF4', sourceSheet: 'Deleted_Data_LB_Summary' },
  'Deleted_LoadingUnloadingTime':   { sourceId: '1WoV7UQc-N4IaJTaCQ9u431jmfFefGjs7p4Ls0wwncF4', sourceSheet: 'Deleted_LoadingUnloadingTime' },
  'Deleted_DataFBPProduction':      { sourceId: '1WoV7UQc-N4IaJTaCQ9u431jmfFefGjs7p4Ls0wwncF4', sourceSheet: 'Deleted_DataFBPProduction' },
  'Deleted_Data_Packing_ChillWeight':   { sourceId: '1WoV7UQc-N4IaJTaCQ9u431jmfFefGjs7p4Ls0wwncF4', sourceSheet: 'Deleted_Data_Packing_ChillWeight' },
  'Deleted_Data_Packing_BlastFreezerTime':   { sourceId: '1WoV7UQc-N4IaJTaCQ9u431jmfFefGjs7p4Ls0wwncF4', sourceSheet: 'Deleted_Data_Packing_BlastFreezerTime' },
  'Deleted_Data_Packing_Giblet':    { sourceId: '1WoV7UQc-N4IaJTaCQ9u431jmfFefGjs7p4Ls0wwncF4', sourceSheet: 'Deleted_Data_Packing_Giblet' },
  'Deleted_Data_Easy_Material':     { sourceId: '1WoV7UQc-N4IaJTaCQ9u431jmfFefGjs7p4Ls0wwncF4', sourceSheet: 'Deleted_Data_Easy_Material' },
  'Deleted_DataEasyProduction':     { sourceId: '1WoV7UQc-N4IaJTaCQ9u431jmfFefGjs7p4Ls0wwncF4', sourceSheet: 'Deleted_Data_Easy_Production' },
  'Deleted_Data_LB_Consumable':       { sourceId: '1WoV7UQc-N4IaJTaCQ9u431jmfFefGjs7p4Ls0wwncF4', sourceSheet: 'Deleted_Data_LB_Consumable' },
  'Deleted_Data_EV_Consumable':       { sourceId: '1WoV7UQc-N4IaJTaCQ9u431jmfFefGjs7p4Ls0wwncF4', sourceSheet: 'Deleted_Data_EV_Consumable' },
  'Deleted_Data_FBP_Consumable':      { sourceId: '1WoV7UQc-N4IaJTaCQ9u431jmfFefGjs7p4Ls0wwncF4', sourceSheet: 'Deleted_Data_FBP_Consumable' },
  'Deleted_Data_Packing_Consumable':  { sourceId: '1WoV7UQc-N4IaJTaCQ9u431jmfFefGjs7p4Ls0wwncF4', sourceSheet: 'Deleted_Data_Packing_Consumable' },
  'Deleted_Data_Packing2_Consumable': { sourceId: '1WoV7UQc-N4IaJTaCQ9u431jmfFefGjs7p4Ls0wwncF4', sourceSheet: 'Deleted_Data_Packing2_Consumable' },
  'Deleted_Data_Easy_Consumable':     { sourceId: '1WoV7UQc-N4IaJTaCQ9u431jmfFefGjs7p4Ls0wwncF4', sourceSheet: 'Deleted_Data_Easy_Consumable' },
  'KPI_Status': { sourceId: '', sourceSheet: 'KPI_Status' }
};

// ===================================================================
// KPI email configuration
// ===================================================================
const KPI_MAIL_CONFIG = {
  'kpi-01': {
    sheetName: 'Live_Bird_Bay_Mortality_Rate_%',
    kpiNo: '01',
    kpiName: 'Bay Mortality',
    actualHeader: 'Bay_Mortality%',
    statusHeader: 'Status',
    responseHeader: 'Response',
    flagHeader: 'M',
    standard: 0.0005,
    isLowerBetter: true,
    isPercent: true,
    recipients: ['nilupalakshan933@gmail.com', '']
  },
  'kpi-02': {
    sheetName: 'Birds_Unloading_Rate_%',
    kpiNo: '02',
    kpiName: 'Birds Unloading Rate',
    actualHeader: 'Unloading_Rate_%',
    statusHeader: 'Status',
    responseHeader: 'Response',
    flagHeader: 'M',
    standard: 4500,
    isLowerBetter: false,
    isPercent: false,
    recipients: ['nilupalakshan933@gmail.com', '']
  },
  'kpi-03': {
    sheetName: 'Slaughter_Line_Efficiency_%',
    kpiNo: '03',
    kpiName: 'Slaughter Line Efficiency',
    actualHeader: 'Efficiency %',
    statusHeader: 'Status',
    responseHeader: 'Response',
    flagHeader: 'M',
    standard: 0.95,
    isLowerBetter: false,
    isPercent: true,
    recipients: ['nilupalakshan933@gmail.com', '']
  },
  'kpi-04': {
    sheetName: 'Packing_Line_Efficiency_%',
    kpiNo: '04',
    kpiName: 'Packing Line Efficiency',
    actualHeader: 'Efficiency %',
    statusHeader: 'Status',
    responseHeader: 'Response',
    flagHeader: 'M',
    standard: 0.95,
    isLowerBetter: false,
    isPercent: true,
    recipients: ['nilupalakshan933@gmail.com', '']
  },
  'kpi-05': {
    sheetName: 'Dressed_Yield_%',
    kpiNo: '05',
    kpiName: 'Dressed Yield',
    actualHeader: 'Dressed_Yield_%',
    statusHeader: 'Status',
    responseHeader: 'Response',
    flagHeader: 'M',
    standard: 0.79,
    isLowerBetter: false,
    isPercent: true,
    recipients: ['nilupalakshan933@gmail.com', '']
  },
  'kpi-06': {
    sheetName: 'Chill_Loss_%',
    kpiNo: '06',
    kpiName: 'Chill Loss',
    actualHeader: 'Chill_loss_%',
    statusHeader: 'Status',
    responseHeader: 'Response',
    flagHeader: 'M',
    standard: 0.02,
    isLowerBetter: true,
    isPercent: true,
    recipients: ['nilupalakshan933@gmail.com', '']
  }
};

// ===================================================================
// HTTP handlers
// ===================================================================

function doGet(e) {
  try {
    if (e.parameter.action !== 'list') {
      return jsonResponse_({ error: 'Invalid or missing action' });
    }
    return jsonResponse_(getSheetDataCached_(e.parameter.sheet));   // ⚡ cached
  } catch (error) {
    return jsonResponse_({ error: error.message });
  }
}

function doPost(e) {
  try {
    const request = JSON.parse(e.postData.contents);
    const data = request.data || {};

    if (request.action === 'login') {
      return jsonResponse_(handleLogin_(getSheet_('Users'), data));
    }

    // List action via POST — GET redirect cache ප්‍රශ්නය විසඳන්න
    if (request.action === 'list') {
      const sheetName = request.sheet;
      if (!sheetName) return jsonResponse_({ error: 'Missing sheet name' });
      return jsonResponse_(getSheetDataCached_(sheetName));          // ⚡ cached
    }

        // 🆕 Append action — save new record(s) to a sheet
    if (request.action === 'append') {
      const sheetName = request.sheet;
      const rows = request.rows || [];      // array of objects

      if (!sheetName) return jsonResponse_({ error: 'Missing sheet name' });
      if (!Array.isArray(rows) || rows.length === 0) {
        return jsonResponse_({ error: 'No rows provided' });
      }

      try {
        const result = appendRows_(sheetName, rows);
        bumpCacheVersion_();                                         // ⚡ invalidate cache
        return jsonResponse_({ success: true, saved: result.saved, sheet: sheetName });
      } catch (err) {
        bumpCacheVersion_();   // a partial write may have happened
        return jsonResponse_({ error: err.message });
      }
    }

    // 🆕 Update action — update an existing record
    if (request.action === 'update') {
      const sheetName = request.sheet;
      const rowIndex  = request.rowIndex;   // 1-based sheet row
      const data      = request.data || {};

      if (!sheetName) return jsonResponse_({ error: 'Missing sheet name' });
      if (!rowIndex) return jsonResponse_({ error: 'Missing rowIndex' });

      try {
        const result = updateRow_(sheetName, rowIndex, data);
        bumpCacheVersion_();                                         // ⚡ invalidate cache
        return jsonResponse_({ success: true, updated: result.updated });
      } catch (err) {
        bumpCacheVersion_();
        return jsonResponse_({ error: err.message });
      }
    }

    // 🆕 Delete action
    if (request.action === 'delete') {
      const sheetName = request.sheet;
      const rowIndex  = request.rowIndex;

      if (!sheetName) return jsonResponse_({ error: 'Missing sheet name' });
      if (!rowIndex) return jsonResponse_({ error: 'Missing rowIndex' });

      try {
        const sheet = getSheet_(sheetName);
        sheet.deleteRow(rowIndex);
        bumpCacheVersion_();                                         // ⚡ invalidate cache
        return jsonResponse_({ success: true, deleted: rowIndex });
      } catch (err) {
        bumpCacheVersion_();
        return jsonResponse_({ error: err.message });
      }
    }

    return jsonResponse_({ error: 'Invalid action' });
  } catch (error) {
    return jsonResponse_({ error: error.message });
  }
}

// ===================================================================
// Login
// ===================================================================

function handleLogin_(sheet, data) {
  const user = getSheetData_(sheet).find(row =>
    String(row.Username) === String(data.username) &&
    String(row.Password) === String(data.password)
  );
  if (!user) return { success: false };

  return {
    success: true,
    username: user.Username,
    role: user.Role || 'Staff',
    allowedTabs: String(user.AllowedTabs || '').split(',').map(x => x.trim()).filter(Boolean),
    noEditTabs: String(user.NoEditTabs || '').split(',').map(x => x.trim().toLowerCase()).filter(Boolean),
    noDeleteTabs: String(user.NoDeleteTabs || '').split(',').map(x => x.trim().toLowerCase()).filter(Boolean)
  };
}

// ===================================================================
// Sheet helpers
// ===================================================================

// Main sheet resolver — checks SHEET_SOURCE_MAP_ first, falls back to target
function getSheet_(sheetName) {
  const mapping = SHEET_SOURCE_MAP_[sheetName];

  if (mapping && mapping.sourceId) {            // ⚡ skip openById('') for empty ids
    try {
      const sourceSS = openSS_(mapping.sourceId);   // ⚡ reused within one execution
      const srcSheet = sourceSS.getSheetByName(mapping.sourceSheet);
      if (srcSheet) return srcSheet;

      console.warn(`[getSheet_] "${sheetName}" — source sheet "${mapping.sourceSheet}" not found`);
    } catch (err) {
      console.warn(`[getSheet_] ${sheetName}: ${err.message} — falling back to target`);
    }
  }

  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(sheetName);
  if (!sheet) throw new Error(`Sheet "${sheetName}" not found`);
  return sheet;
}

// KPI sheets — always from target spreadsheet
// (KPI sheets have Status/Response columns that need to be writable)
function getKpiSheet_(sheetName) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(sheetName);
  if (!sheet) throw new Error(`KPI sheet "${sheetName}" not found in target spreadsheet`);
  return sheet;
}

// Read any sheet → array of row objects
//   - Auto-detects the header row (scans first 10 rows)
//   - Formats dates and times properly
function getSheetData_(sheet) {
  const timezone = SpreadsheetApp.getActiveSpreadsheet().getSpreadsheetTimeZone();
  const values = sheet.getDataRange().getValues();

  // Auto-detect the header row — first row with 2+ non-empty string headers
  let headerRowIndex = -1;
  for (let i = 0; i < Math.min(values.length, 10); i++) {
    const row = values[i];
    const nonEmptyStrings = row.filter((c) =>
      c !== "" && c !== null && c !== undefined &&
      typeof c === "string" && c.trim() !== ""
    );
    if (nonEmptyStrings.length >= 2) {
      headerRowIndex = i;
      break;
    }
  }

  if (headerRowIndex === -1) {
    console.warn(`[getSheetData_] No header row found in "${sheet.getName()}"`);
    return [];
  }

  const headers = values[headerRowIndex] || [];

  return values
    .slice(headerRowIndex + 1)
    .map((row, idx) => {
      // Skip empty rows
      if (row.join("") === "") return null;

      const result = {
        _rowIndex: headerRowIndex + 2 + idx,   // 🆕 actual sheet row (1-based)
      };
      headers.forEach((header, index) => {
        const key = String(header || "").trim();
        if (!key) return;
        result[key] = formatCellValue_(row[index], timezone);
      });
      return result;
    })
    .filter((r) => r !== null);
}

// Format a cell value:
//   - Time-only dates (epoch 1899-12-30) → "HH:mm:ss"
//   - Full dates                        → "yyyy-MM-dd"
//   - Everything else                   → unchanged
function formatCellValue_(value, timezone) {
  if (!(value instanceof Date)) return value;

  const year = value.getFullYear();

  // Google Sheets time-only values use epoch dates 1899-12-30 / 1899-12-31
  if (year === 1899 || year === 1900) {
    const hh = String(value.getHours()).padStart(2, "0");
    const mm = String(value.getMinutes()).padStart(2, "0");
    const ss = String(value.getSeconds()).padStart(2, "0");
    return `${hh}:${mm}:${ss}`;
  }

  return Utilities.formatDate(value, timezone, "yyyy-MM-dd");
}

function findColumnIndex_(headers, name) {
  const index = headers.findIndex(h =>
    String(h).trim().toLowerCase() === String(name).trim().toLowerCase()
  );
  if (index === -1) {
    throw new Error(`Column "${name}" not found. Available: ${headers.join(', ')}`);
  }
  return index;
}

// ===================================================================
// KPI Daily Email Alerts — setup (run once manually)
// ===================================================================

function setupDailyKpiMailTrigger() {
  ScriptApp.getProjectTriggers().filter(t =>
    t.getHandlerFunction() === 'sendDailyKpiMails'
  ).forEach(t => ScriptApp.deleteTrigger(t));

  ScriptApp.newTrigger('sendDailyKpiMails')
    .timeBased()
    .everyMinutes(5)
    .create();

  console.log('✅ Trigger created: sendDailyKpiMails (every 5 min)');
}

function removeDailyKpiMailTrigger() {
  ScriptApp.getProjectTriggers().filter(t =>
    t.getHandlerFunction() === 'sendDailyKpiMails'
  ).forEach(t => ScriptApp.deleteTrigger(t));

  console.log('✅ Trigger removed: sendDailyKpiMails');
}

function setupKpiReplyRecorderTrigger() {
  ScriptApp.getProjectTriggers().filter(t =>
    t.getHandlerFunction() === 'recordKpiReplies'
  ).forEach(t => ScriptApp.deleteTrigger(t));

  ScriptApp.newTrigger('recordKpiReplies')
    .timeBased()
    .everyMinutes(5)
    .create();

  console.log('✅ Trigger created: recordKpiReplies (every 5 min)');
}

function removeKpiReplyRecorderTrigger() {
  ScriptApp.getProjectTriggers().filter(t =>
    t.getHandlerFunction() === 'recordKpiReplies'
  ).forEach(t => ScriptApp.deleteTrigger(t));

  console.log('✅ Trigger removed: recordKpiReplies');
}

// ===================================================================
// Trigger management — utility
// ===================================================================

function fixKpiTriggers() {
  console.log('═══ FIXING KPI TRIGGERS ═══\n');

  // 1) Delete all existing triggers
  const allTriggers = ScriptApp.getProjectTriggers();
  console.log(`Current triggers: ${allTriggers.length}`);

  allTriggers.forEach(t => {
    const fn = t.getHandlerFunction();
    console.log(`  🗑️  Deleting trigger: ${fn}`);
    ScriptApp.deleteTrigger(t);
  });

  console.log('\n✅ All old triggers removed\n');

  // 2) Create new triggers
  try {
    ScriptApp.newTrigger('sendDailyKpiMails')
      .timeBased()
      .everyMinutes(5)
      .create();
    console.log('✅ Created trigger: sendDailyKpiMails (every 5 min)');
  } catch (err) {
    console.error('❌ Failed to create sendDailyKpiMails trigger:', err.message);
  }

  try {
    ScriptApp.newTrigger('recordKpiReplies')
      .timeBased()
      .everyMinutes(5)
      .create();
    console.log('✅ Created trigger: recordKpiReplies (every 5 min)');
  } catch (err) {
    console.error('❌ Failed to create recordKpiReplies trigger:', err.message);
  }

  // 3) Verify
  console.log('\n═══ VERIFICATION ═══');
  const finalTriggers = ScriptApp.getProjectTriggers();
  console.log(`Total triggers now: ${finalTriggers.length}`);
  finalTriggers.forEach(t => {
    console.log(`  📌 ${t.getHandlerFunction()} — ${t.getEventType()}`);
  });

  SpreadsheetApp.getActive().toast('KPI triggers fixed!', 'Done', 5);
}

function checkTriggerStatus() {
  const triggers = ScriptApp.getProjectTriggers();
  console.log(`Total triggers: ${triggers.length}\n`);

  if (triggers.length === 0) {
    console.log('❌ No triggers — run fixKpiTriggers() to create them');
    return;
  }

  triggers.forEach(t => {
    console.log(`📌 ${t.getHandlerFunction()} (${t.getEventType()})`);
  });

  console.log('\n═══ PENDING W ROWS CHECK ═══');
  const tz = SpreadsheetApp.getActive().getSpreadsheetTimeZone();

  Object.keys(KPI_MAIL_CONFIG).forEach(kpiKey => {
    const config = KPI_MAIL_CONFIG[kpiKey];
    let sheet;
    try {
      sheet = getKpiSheet_(config.sheetName);
    } catch (err) {
      return;
    }
    const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
    const flagCol = findColumnIndex_(headers, config.flagHeader) + 1;
    const statusCol = findColumnIndex_(headers, config.statusHeader) + 1;
    const numRows = sheet.getLastRow() - 1;
    if (numRows < 1) return;

    const flags = sheet.getRange(2, flagCol, numRows, 1).getValues();
    const statuses = sheet.getRange(2, statusCol, numRows, 1).getValues();

    let wPending = 0;
    for (let i = 0; i < numRows; i++) {
      const flag = String(flags[i][0] || '').trim().toUpperCase();
      const status = String(statuses[i][0] || '').trim().toLowerCase();
      if (flag === 'W' && status !== 'sent') wPending++;
    }

    console.log(`${kpiKey.toUpperCase()}: ${wPending} pending W rows`);
  });

  console.log('\n═══ wFirstSeen TRACKING ═══');
  const props = PropertiesService.getDocumentProperties();
  const wKeys = Object.keys(props.getProperties()).filter(k => k.startsWith('wFirstSeen:'));
  console.log(`Tracked: ${wKeys.length} rows`);
}

function resetAllTrackingProperties() {
  const props = PropertiesService.getDocumentProperties();
  const all = props.getProperties();
  let count = 0;

  Object.keys(all).forEach(key => {
    if (key.startsWith('wFirstSeen:') || key.startsWith('reply:')) {
      props.deleteProperty(key);
      count++;
    }
  });

  console.log(`✅ Cleared ${count} tracking properties.`);
  SpreadsheetApp.getActive().toast(`Cleared ${count} tracking entries`, 'Reset Done', 5);
}

// ===================================================================
// Main scanner — runs every 5 minutes
// ===================================================================

function sendDailyKpiMails() {
  const lock = LockService.getDocumentLock();
  lock.waitLock(30000);
  try {
    const tz = SpreadsheetApp.getActive().getSpreadsheetTimeZone();
    const today = Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd');

    Object.keys(KPI_MAIL_CONFIG).forEach(kpiKey => {
      try {
        processKpiMails_(kpiKey, today, tz);
      } catch (err) {
        console.error(`[KPI Mail] ${kpiKey} failed:`, err);
      }
    });
  } finally {
    lock.releaseLock();
  }
}

// ===================================================================
// Process one KPI sheet
// ===================================================================

function processKpiMails_(kpiKey, today, tz) {
  const config = KPI_MAIL_CONFIG[kpiKey];
  const sheet = getKpiSheet_(config.sheetName);

  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return;

  const props = PropertiesService.getDocumentProperties();
  const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
  const dateCol   = findColumnIndex_(headers, 'Date') + 1;
  const flagCol   = findColumnIndex_(headers, config.flagHeader) + 1;
  const statusCol = findColumnIndex_(headers, config.statusHeader) + 1;
  const actualCol = findColumnIndex_(headers, config.actualHeader) + 1;

  const numRows = lastRow - 1;
  const dateValues   = sheet.getRange(2, dateCol,   numRows, 1).getValues();
  const flagValues   = sheet.getRange(2, flagCol,   numRows, 1).getValues();
  const statusValues = sheet.getRange(2, statusCol, numRows, 1).getValues();
  const actualValues = sheet.getRange(2, actualCol, numRows, 1).getValues();

  for (let i = 0; i < numRows; i++) {
    const row     = i + 2;
    const rowDate = formatDateValue_(dateValues[i][0], tz);
    const flag    = String(flagValues[i][0]   || '').trim().toUpperCase();
    const status  = String(statusValues[i][0] || '').trim().toLowerCase();
    const rawActual = actualValues[i][0];
    const actual  = Number(rawActual);

    const trackKey = `wFirstSeen:${sheet.getSheetId()}:${row}`;

    // Skip + clear when M != "W" or Status = "Sent"
    if (flag !== 'W' || status === 'sent') {
      props.deleteProperty(trackKey);
      continue;
    }

    // Actual value missing/invalid → skip
    if (rawActual === '' || rawActual === null || rawActual === undefined) continue;
    if (!isFinite(actual)) continue;

    // Delay logic — send only on the day AFTER "W" first appeared
    const firstSeenDate = props.getProperty(trackKey);

    if (!firstSeenDate) {
      props.setProperty(trackKey, today);
      continue;
    }

    if (firstSeenDate === today) continue;

    // Send email now
    sendDailyKpiMail_(kpiKey, config, rowDate, actual);

    // Mark Status = "Sent" and clear tracking
    sheet.getRange(row, statusCol)
      .setValue('Sent')
      .setNote(`Sent on ${new Date().toISOString()} | Value: ${formatKpiValue_(actual, config)}`);

    props.deleteProperty(trackKey);
  }
}

// ===================================================================
// Send one KPI alert email
// ===================================================================

function sendDailyKpiMail_(kpiKey, config, dateStr, actual) {
  const status = getKpiStatusLabel_(actual, config);
  const BELL = String.fromCodePoint(0x1F514);

  const subject  = `${BELL} Daily KPI Result Alert | KPI ${config.kpiNo} - ${config.kpiName} | ${formatDateDisplay_(dateStr)}`;
  const htmlBody = renderDailyKpiMailHtml_(kpiKey, config, dateStr, actual, status);
  const textBody = renderDailyKpiMailText_(kpiKey, config, dateStr, actual, status);

  const options = { htmlBody, name: EMAIL_SENDER.name };
  if (EMAIL_SENDER.from)    options.from    = EMAIL_SENDER.from;
  if (EMAIL_SENDER.replyTo) options.replyTo = EMAIL_SENDER.replyTo;

  const to = config.recipients.filter(Boolean).join(',');
  if (!to) throw new Error(`No recipients configured for ${kpiKey}`);

  GmailApp.sendEmail(to, subject, textBody, options);
}

// ===================================================================
// Status classification
// ===================================================================

function getKpiStatusLabel_(value, config) {
  const std = config.standard;

  const EMOJI_ = {
    good:     String.fromCodePoint(0x2705),                                  // ✅
    caution:  String.fromCodePoint(0x26A0) + String.fromCodePoint(0xFE0F),   // ⚠️
    warning:  String.fromCodePoint(0x1F536),                                 // 🔶
    critical: String.fromCodePoint(0x1F534)                                  // 🔴
  };

  if (config.isLowerBetter) {
    if (value <= std)       return { label: 'Good',     color: '#2e7d32', emoji: EMOJI_.good };
    if (value <= std * 1.5) return { label: 'Caution',  color: '#d58b00', emoji: EMOJI_.caution };
    if (value <= std * 2)   return { label: 'Warning',  color: '#e65100', emoji: EMOJI_.warning };
    return                         { label: 'Critical', color: '#c62828', emoji: EMOJI_.critical };
  } else {
    if (value >= std)       return { label: 'Good',     color: '#2e7d32', emoji: EMOJI_.good };
    if (value >= std * 0.9) return { label: 'Caution',  color: '#d58b00', emoji: EMOJI_.caution };
    if (value >= std * 0.8) return { label: 'Warning',  color: '#e65100', emoji: EMOJI_.warning };
    return                         { label: 'Critical', color: '#c62828', emoji: EMOJI_.critical };
  }
}

// ===================================================================
// Value formatting
// ===================================================================

function formatKpiValue_(value, config) {
  if (config.isPercent) {
    return `${(value * 100).toFixed(2)}%`;
  }
  return Number(value).toLocaleString('en-US', { maximumFractionDigits: 2 });
}

function formatStandardValue_(config) {
  if (config.isPercent) {
    return `${(config.standard * 100).toFixed(2)}%`;
  }
  return Number(config.standard).toLocaleString('en-US');
}

function formatDifference_(actual, config) {
  const diff = actual - config.standard;
  const sign = diff >= 0 ? '+' : '';
  if (config.isPercent) {
    return `${sign}${(diff * 100).toFixed(2)}%`;
  }
  return `${sign}${diff.toFixed(2)}`;
}

// ===================================================================
// Exceptional-result detection
// ===================================================================

function getExceptionalMessage_(kpiKey, config, actual) {
  const std = Number(config.standard);
  if (!isFinite(std) || !isFinite(actual)) return null;

  const isExceptional = config.isLowerBetter
    ? actual <= std * 0.7
    : actual >= std * 1.1;

  if (!isExceptional) return null;

  const MESSAGES_ = {
    'kpi-01': 'Bay mortality is well below the standard — excellent bird handling and flock health.',
    'kpi-02': 'Unloading rate is significantly above the standard — highly efficient unloading operations.',
    'kpi-03': 'Slaughter line efficiency is well above the standard — outstanding throughput performance.',
    'kpi-04': 'Packing line efficiency is well above the standard — excellent packing performance.',
    'kpi-05': 'Dressed yield is well above the standard — excellent yield utilisation.',
    'kpi-06': 'Chill loss is well below the standard — highly efficient chilling operation.'
  };

  return MESSAGES_[kpiKey] || null;
}

// ===================================================================
// HTML email body
// ===================================================================

function renderDailyKpiMailHtml_(kpiKey, config, dateStr, actual, status) {
  const actualDisplay   = formatKpiValue_(actual, config);
  const standardDisplay = formatStandardValue_(config);
  const diffDisplay     = formatDifference_(actual, config);

  const BELL = String.fromCodePoint(0x1F514);
  const STAR = String.fromCodePoint(0x2B50);

  const exceptionalMsg = getExceptionalMessage_(kpiKey, config, actual);
  const exceptionalBlock = exceptionalMsg
    ? `<div style="background:#e8f5e9;border-left:5px solid #2e7d32;padding:12px 16px;margin:0 0 16px 0;border-radius:4px;">
         <div style="font-size:13px;font-weight:700;color:#2e7d32;margin-bottom:4px;">
           ${STAR} Outstanding Performance
         </div>
         <div style="font-size:13px;color:#1f2937;line-height:1.5;">
           ${exceptionalMsg}
         </div>
       </div>`
    : '';

  return `<!doctype html>
<html>
<head>
  <meta charset="UTF-8">
  <meta http-equiv="Content-Type" content="text/html; charset=UTF-8">
</head>
<body style="margin:0;padding:0;background:#f4f6fa;font-family:Arial,Helvetica,sans-serif;color:#2f343b;">
  <div style="max-width:680px;margin:0 auto;background:#ffffff;border:1px solid #e5e7eb;border-radius:6px;overflow:hidden;">

    <div style="background:#082f6b;color:#ffffff;padding:22px 28px;">
      <h1 style="margin:0;font-size:20px;font-weight:700;">${BELL} Daily KPI Result Alert</h1>
      <div style="margin-top:6px;font-size:13px;opacity:0.9;">Production Department</div>
    </div>

    <div style="padding:22px 28px 6px 28px;">
      <div style="font-size:15px;font-weight:700;color:#082f6b;">
        KPI No ${config.kpiNo} &nbsp;—&nbsp; ${config.kpiName}
      </div>
      <div style="margin-top:4px;font-size:13px;color:#6b7280;">
        Date: ${formatDateDisplay_(dateStr)}
      </div>
    </div>

    <div style="padding:10px 28px 0 28px;font-size:14px;line-height:1.55;">
      <p style="margin:0 0 12px 0;">Dear Manager,</p>
      <p style="margin:0 0 14px 0;">
        This is the daily KPI result notification for <strong>${config.kpiName}</strong>
        for the date mentioned above.
        Please review the values below and provide your feedback by replying to this email.
      </p>
    </div>

    <div style="padding:0 28px;">
      <table style="width:100%;border-collapse:collapse;font-size:14px;margin-top:4px;">
        <thead>
          <tr>
            <th style="background:#082f6b;color:#ffffff;text-align:left;padding:11px 14px;border:1px solid #082f6b;">Parameter</th>
            <th style="background:#082f6b;color:#ffffff;text-align:center;padding:11px 14px;border:1px solid #082f6b;">Value</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td style="padding:11px 14px;border:1px solid #d1d5db;background:#f8fafc;">Standard</td>
            <td style="padding:11px 14px;border:1px solid #d1d5db;text-align:center;">${standardDisplay}</td>
          </tr>
          <tr>
            <td style="padding:11px 14px;border:1px solid #d1d5db;background:#f8fafc;">Actual</td>
            <td style="padding:11px 14px;border:1px solid #d1d5db;text-align:center;font-weight:700;">${actualDisplay}</td>
          </tr>
          <tr>
            <td style="padding:11px 14px;border:1px solid #d1d5db;background:#f8fafc;">Difference (Act − Std)</td>
            <td style="padding:11px 14px;border:1px solid #d1d5db;text-align:center;">${diffDisplay}</td>
          </tr>
          <tr>
            <td style="padding:11px 14px;border:1px solid #d1d5db;background:#f8fafc;">Status</td>
            <td style="padding:11px 14px;border:1px solid #d1d5db;text-align:center;font-weight:700;color:${status.color};">
              ${status.emoji} ${status.label}
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <div style="padding:18px 28px 4px 28px;font-size:14px;line-height:1.55;">
      ${exceptionalBlock}
      <p style="margin:0 0 14px 0;">
        Kindly reply to this email with your remarks or corrective action concerning the above
        KPI result so that it can be recorded against the relevant production record.
      </p>
    </div>

    <div style="padding:18px 28px 24px 28px;font-size:13px;color:#4b5563;border-top:1px solid #e5e7eb;margin-top:12px;">
      <p style="margin:0 0 4px 0;">Thank you.</p>
      <p style="margin:0;">
        MIS Department,<br>
        Imo Chicken &amp; Agro (Pvt) Ltd.
      </p>
    </div>

  </div>
</body>
</html>`;
}

// ===================================================================
// Plain-text fallback
// ===================================================================

function renderDailyKpiMailText_(kpiKey, config, dateStr, actual, status) {
  const actualDisplay   = formatKpiValue_(actual, config);
  const standardDisplay = formatStandardValue_(config);
  const diffDisplay     = formatDifference_(actual, config);

  const BELL = String.fromCodePoint(0x1F514);
  const STAR = String.fromCodePoint(0x2B50);

  const exceptionalMsg = getExceptionalMessage_(kpiKey, config, actual);
  const exceptionalLine = exceptionalMsg
    ? `\n${STAR} Outstanding Performance\n${exceptionalMsg}\n`
    : '';

  return `${BELL} Daily KPI Result Alert
Production Department
KPI No ${config.kpiNo} - ${config.kpiName}

Dear Manager,

This is the daily KPI result notification for ${config.kpiName} on ${formatDateDisplay_(dateStr)}.

Standard   : ${standardDisplay}
Actual     : ${actualDisplay}
Difference : ${diffDisplay}
Status     : ${status.label}
${exceptionalLine}
Kindly reply to this email with your remarks or corrective action concerning the above KPI result.

Thank you.
MIS Department,
Imo Chicken & Agro (Pvt) Ltd.`;
}

// ===================================================================
// Date helpers
// ===================================================================

function formatDateValue_(value, tz) {
  if (!value) return '';
  if (value instanceof Date) {
    return Utilities.formatDate(value, tz || Session.getScriptTimeZone(), 'yyyy-MM-dd');
  }
  return String(value).slice(0, 10);
}

function formatDateDisplay_(isoDate) {
  if (!isoDate) return '—';
  const parts = String(isoDate).split('-');
  if (parts.length !== 3) return String(isoDate);
  const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  return `${parts[2]} ${months[Number(parts[1]) - 1]} ${parts[0]}`;
}

// ===================================================================
// Scan the owner's inbox for replies
// ===================================================================

function recordKpiReplies() {
  const processed = PropertiesService.getDocumentProperties();
  const ownAddresses = [Session.getEffectiveUser().getEmail()]
    .concat(GmailApp.getAliases())
    .filter(Boolean)
    .map(a => a.toLowerCase());

  const threads = GmailApp.search('subject:"Daily KPI Result Alert" newer_than:30d', 0, 100);

  threads.forEach(thread => {
    const meta = resolveKpiThreadTarget_(thread);
    if (!meta) return;
    const { config, row } = meta;

    const sheet = getKpiSheet_(config.sheetName);

    const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
    const responseCol = findColumnIndex_(headers, config.responseHeader) + 1;

    thread.getMessages().slice(1).forEach(message => {
      const messageId = message.getId();
      if (processed.getProperty(`reply:${messageId}`)) return;
      if (!message.isInInbox()) return;

      const sender = extractEmailAddress_(message.getFrom());
      if (!sender) return;
      if (ownAddresses.includes(sender.toLowerCase())) return;

      // Skip system emails (mailer-daemon, postmaster, etc.)
      const senderLower = sender.toLowerCase();
      const BLOCKED_ = ['mailer-daemon@', 'postmaster@', 'no-reply@', 'noreply@', 'do-not-reply@', 'donotreply@'];
      if (BLOCKED_.some(p => senderLower.includes(p))) return;

      const text = cleanReplyBody_(message.getPlainBody());
      if (!text) return;

      const timestamp = Utilities.formatDate(
        message.getDate(),
        SpreadsheetApp.getActive().getSpreadsheetTimeZone(),
        'yyyy-MM-dd HH:mm'
      );
      const entry = `[${timestamp}] ${sender}: ${text}`;

      const cell = sheet.getRange(row, responseCol);
      const existing = String(cell.getValue() || '').trim();
      cell.setValue(existing ? `${existing}\n\n${entry}` : entry);

      processed.setProperty(`reply:${messageId}`, 'recorded');
    });
  });
}

// ===================================================================
// Figure out which sheet row a reply belongs to (from subject line)
// ===================================================================

function resolveKpiThreadTarget_(thread) {
  const subject = thread.getFirstMessageSubject() || '';

  const match = subject.match(/KPI\s+(\d{2})\s*-\s*[^|]+\|\s*(\d{2})\s+([A-Za-z]{3})\s+(\d{4})/);
  if (!match) return null;

  const [, kpiNo, day, monAbbr, year] = match;
  const kpiKey = `kpi-${kpiNo}`;
  const config = KPI_MAIL_CONFIG[kpiKey];
  if (!config) return null;

  const months = { Jan:1,Feb:2,Mar:3,Apr:4,May:5,Jun:6,Jul:7,Aug:8,Sep:9,Oct:10,Nov:11,Dec:12 };
  const m = months[monAbbr];
  if (!m) return null;
  const dateStr = `${year}-${String(m).padStart(2, '0')}-${day}`;

  const sheet = getKpiSheet_(config.sheetName);

  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return null;

  const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
  const dateCol = findColumnIndex_(headers, 'Date') + 1;
  const tz = SpreadsheetApp.getActive().getSpreadsheetTimeZone();

  const numRows = lastRow - 1;
  const dateValues = sheet.getRange(2, dateCol, numRows, 1).getValues();

  for (let i = 0; i < numRows; i++) {
    const d = formatDateValue_(dateValues[i][0], tz);
    if (d === dateStr) return { config, row: i + 2 };
  }
  return null;
}

function extractEmailAddress_(from) {
  const match = String(from || '').match(/<([^>]+)>/);
  return match ? match[1].trim() : String(from || '').trim();
}

function cleanReplyBody_(body) {
  let text = String(body || '').replace(/\r/g, '').trim();
  if (!text) return '';

  const cutPoints = [
    text.search(/\nOn\s/i),
    text.search(/\n>\s?/),
    text.search(/\n[-_]{3,}\n/)
  ].filter(i => i >= 0).sort((a, b) => a - b);

  if (cutPoints.length) text = text.substring(0, cutPoints[0]);
  return text.trim();
}

// ===================================================================
// Write operations
// ===================================================================

function appendRows_(sheetName, rows) {
  const sheet = getSheet_(sheetName);
  const lastCol = sheet.getLastColumn();
  const headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0];

  let saved = 0;

  rows.forEach((row) => {
    const rowArray = headers.map((h) => {
      const key = String(h || '').trim();
      if (!key) return '';
      const v = row[key];
      return (v === undefined || v === null) ? '' : v;
    });

    // 🆕 If first header is "Timestamp" and value is empty, auto-generate
    if (headers[0] && String(headers[0]).trim() === "Timestamp" && !rowArray[0]) {
      rowArray[0] = Utilities.formatDate(
        new Date(),
        SpreadsheetApp.getActiveSpreadsheet().getSpreadsheetTimeZone(),
        "yyyy-MM-dd HH:mm:ss"
      );
    }

    sheet.appendRow(rowArray);
    saved++;
  });

  return { saved };
}

function updateRow_(sheetName, rowIndex, data) {
  const sheet = getSheet_(sheetName);
  const lastCol = sheet.getLastColumn();
  const headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0];

  let updated = 0;
  headers.forEach((h, i) => {
    const key = String(h || '').trim();
    if (!key) return;
    if (data[key] === undefined) return;

    sheet.getRange(rowIndex, i + 1).setValue(data[key]);
    updated++;
  });

  return { updated };
}

// ===================================================================
// Shared response helper
// ===================================================================

function jsonResponse_(value) {
  return ContentService.createTextOutput(JSON.stringify(value))
    .setMimeType(ContentService.MimeType.JSON);
}

function showUrls() {
  console.log("═══ DEPLOYED URL (newest) ═══");
  console.log(ScriptApp.getService().getUrl());
  console.log("");
  console.log("═══ ALL DEPLOYMENTS ═══");
  // Can't list deployments via ScriptApp, so just show current
}
