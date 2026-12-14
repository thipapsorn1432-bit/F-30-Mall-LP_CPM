/**
 * F-30 MALL Safety Patrol - Google Apps Script Backend (Sheets + Drive Photo Upload)
 */

const CONFIG = {
  SPREADSHEET_ID: '', // เว้นว่างไว้หากผูกสคริปต์กับ Google Sheet โดยตรง
  SHEET_NAME: 'Safety_Patrol_Log',
  DRIVE_FOLDER_NAME: 'F30_MALL_Safety_Patrol_Photos',
  TIMEZONE: 'Asia/Bangkok'
};

function doGet() {
  return ContentService
    .createTextOutput('F-30 MALL Safety Patrol API is running.')
    .setMimeType(ContentService.MimeType.TEXT);
}

function getSpreadsheet_() {
  if (CONFIG.SPREADSHEET_ID) {
    return SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID);
  }
  return SpreadsheetApp.getActiveSpreadsheet();
}

function getOrCreatePhotoFolder_() {
  const folders = DriveApp.getFoldersByName(CONFIG.DRIVE_FOLDER_NAME);
  if (folders.hasNext()) {
    return folders.next();
  }
  const folder = DriveApp.createFolder(CONFIG.DRIVE_FOLDER_NAME);
  folder.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  return folder;
}

function saveBase64Photo_(base64DataUrl, fileName) {
  if (!base64DataUrl || base64DataUrl.indexOf('base64,') === -1) return '';
  const parts = base64DataUrl.split(',');
  const mimeMatch = parts[0].match(/:(.*?);/);
  const mimeType = mimeMatch ? mimeMatch[1] : 'image/jpeg';
  const bytes = Utilities.base64Decode(parts[1]);
  const blob = Utilities.newBlob(bytes, mimeType, fileName);

  const folder = getOrCreatePhotoFolder_();
  const file = folder.createFile(blob);
  file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  return file.getUrl();
}

function setupSheets() {
  const ss = getSpreadsheet_();
  let sh = ss.getSheetByName(CONFIG.SHEET_NAME);
  if (!sh) {
    sh = ss.insertSheet(CONFIG.SHEET_NAME);
  }

  const headers = [
    'Timestamp', 'Report Key', 'Date', 'Round / Shift', 'Inspector', 'Position',
    'Completed At', 'Total Points', 'Scanned', 'Normal', 'Issue', 'Status',
    'Issue Photos', 'Detail JSON'
  ];

  if (sh.getLastRow() === 0) {
    sh.getRange(1, 1, 1, headers.length).setValues([headers]);
    sh.setFrozenRows(1);
  }

  return { success: true, sheetUrl: ss.getUrl(), sheetName: CONFIG.SHEET_NAME };
}

function doPost(e) {
  try {
    const raw = (e && e.postData && e.postData.contents) ? e.postData.contents : '{}';
    const body = JSON.parse(raw);

    if (body.action === 'SAVE_INSPECTION' && body.payload) {
      const result = saveInspection(body.payload);
      return ContentService
        .createTextOutput(JSON.stringify(result))
        .setMimeType(ContentService.MimeType.JSON);
    }

    return ContentService
      .createTextOutput(JSON.stringify({ success: false, message: 'ไม่พบคำสั่ง action ที่รองรับ' }))
      .setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return ContentService
      .createTextOutput(JSON.stringify({ success: false, message: err.message }))
      .setMimeType(ContentService.MimeType.JSON);
  }
}

function saveInspection(payload) {
  if (!payload) throw new Error('ไม่พบข้อมูลการตรวจ');

  const total = Number(payload.totalPoints || 46);
  const scanned = Number(payload.scannedCount || 0);
  if (total !== 46 || scanned !== 46) {
    throw new Error('ยังตรวจไม่ครบ 46 จุด (' + scanned + '/' + total + ')');
  }

  const ss = getSpreadsheet_();
  let sh = ss.getSheetByName(CONFIG.SHEET_NAME);
  if (!sh) setupSheets();
  sh = ss.getSheetByName(CONFIG.SHEET_NAME);

  const inspector = payload.inspector || {};
  const completedAt = payload.completedAt || new Date().toISOString();
  const issueCount = Number(payload.issueCount || 0);
  const normalCount = Number(payload.normalCount || 0);
  const roundLabel = inspector.round || inspector.shift || '-';

  // อัปโหลดรูปภาพจุดที่พบประเด็นลง Google Drive และแทนที่ Base64 ด้วย URL
  const checklist = payload.checklist || {};
  const photoLinks = [];

  Object.keys(checklist).forEach(function(pointId) {
    const item = checklist[pointId];
    if (item && item.photoBase64) {
      const safeDate = (inspector.date || 'date').replace(/[^0-9-]/g, '');
      const fileName = safeDate + '_' + (item.code || ('CHK-' + pointId)) + '_' + Date.now() + '.jpg';
      const driveUrl = saveBase64Photo_(item.photoBase64, fileName);
      item.photoUrl = driveUrl;
      delete item.photoBase64;
      if (driveUrl) {
        photoLinks.push('#' + pointId + ' ' + (item.title || '') + ': ' + driveUrl);
      }
    }
  });

  const detail = JSON.stringify({
    round: roundLabel,
    checklist: checklist,
    reportKey: payload.reportKey || '',
    completedAt: completedAt
  });

  sh.appendRow([
    new Date(),
    payload.reportKey || '',
    inspector.date || '',
    roundLabel,
    inspector.name || '',
    inspector.position || '',
    completedAt,
    total,
    scanned,
    normalCount,
    issueCount,
    'COMPLETED',
    photoLinks.join('\n'),
    detail
  ]);

  return {
    success: true,
    savedToSheet: true,
    message: 'บันทึก ' + roundLabel + ' ลง Google Sheets สำเร็จ'
  };
}
