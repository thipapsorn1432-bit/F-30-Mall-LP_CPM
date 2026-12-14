/**
 * F-30 MALL Safety Patrol - Google Apps Script Backend
 * อ้างอิงโครงสร้าง Payload จาก index.html (GitHub Pages)
 * - บันทึกสรุปรอบตรวจ 46 จุด ลงชีต Safety_Patrol_Log
 * - อัปโหลดรูปถ่ายจุดพบประเด็น (photoBase64) ลง Google Drive และแปลงเป็นลิงก์ URL
 * - บันทึกรายการจุดที่พบประเด็นแยกบรรทัดลงชีต Safety_Patrol_Issues เพื่อดูรูปและติดตามแก้ไขง่าย
 */

const CONFIG = {
  SPREADSHEET_ID: 'https://docs.google.com/spreadsheets/d/1VIvAwQQz8OFGWZLoGi2jYIFKi46C9CADAdddEhgVP00/edit?usp=sharing', 
  LOG_SHEET_NAME: 'Safety_Patrol_Log',
  ISSUE_SHEET_NAME: 'Safety_Patrol_Issues',
  DRIVE_FOLDER_NAME: 'F30_MALL_Safety_Patrol_Photos',
  TOTAL_POINTS: 46,
  TIMEZONE: 'Asia/Bangkok'
};

function doGet() {
  return ContentService
    .createTextOutput(JSON.stringify({
      status: 'OK',
      service: 'F-30 MALL Safety Patrol API',
      totalPoints: CONFIG.TOTAL_POINTS
    }))
    .setMimeType(ContentService.MimeType.JSON);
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
  if (!base64DataUrl || typeof base64DataUrl !== 'string' || base64DataUrl.indexOf('base64,') === -1) {
    return '';
  }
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

  // 1. ชีตสรุปรอบการตรวจทั้งหมด
  let logSheet = ss.getSheetByName(CONFIG.LOG_SHEET_NAME);
  if (!logSheet) {
    logSheet = ss.insertSheet(CONFIG.LOG_SHEET_NAME);
  }
  const logHeaders = [
    'Timestamp', 'Report Key', 'Date', 'Round / Shift', 'Inspector', 'Position',
    'Completed At', 'Total Points', 'Scanned', 'Normal', 'Issue', 'Status',
    'Issue Summary', 'Issue Photos', 'Detail JSON'
  ];
  if (logSheet.getLastRow() === 0) {
    logSheet.getRange(1, 1, 1, logHeaders.length).setValues([logHeaders]);
    logSheet.setFrozenRows(1);
  }

  // 2. ชีตรายการจุดที่พบประเด็น (แยก 1 แถวต่อ 1 จุดที่พบปัญหา)
  let issueSheet = ss.getSheetByName(CONFIG.ISSUE_SHEET_NAME);
  if (!issueSheet) {
    issueSheet = ss.insertSheet(CONFIG.ISSUE_SHEET_NAME);
  }
  const issueHeaders = [
    'Timestamp', 'Report Key', 'Date', 'Round / Shift', 'Inspector', 'Position',
    'Point ID', 'Point Code', 'Point Title', 'Note', 'Photo URL', 'Scanned At'
  ];
  if (issueSheet.getLastRow() === 0) {
    issueSheet.getRange(1, 1, 1, issueHeaders.length).setValues([issueHeaders]);
    issueSheet.setFrozenRows(1);
  }

  return {
    success: true,
    sheetUrl: ss.getUrl(),
    sheets: [CONFIG.LOG_SHEET_NAME, CONFIG.ISSUE_SHEET_NAME]
  };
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

  const total = Number(payload.totalPoints || CONFIG.TOTAL_POINTS);
  const scanned = Number(payload.scannedCount || 0);
  if (total !== CONFIG.TOTAL_POINTS || scanned !== CONFIG.TOTAL_POINTS) {
    throw new Error('ยังตรวจไม่ครบ ' + CONFIG.TOTAL_POINTS + ' จุด (' + scanned + '/' + total + ')');
  }

  const ss = getSpreadsheet_();
  let logSheet = ss.getSheetByName(CONFIG.LOG_SHEET_NAME);
  let issueSheet = ss.getSheetByName(CONFIG.ISSUE_SHEET_NAME);
  if (!logSheet || !issueSheet) {
    setupSheets();
    logSheet = ss.getSheetByName(CONFIG.LOG_SHEET_NAME);
    issueSheet = ss.getSheetByName(CONFIG.ISSUE_SHEET_NAME);
  }

  const now = new Date();
  const inspector = payload.inspector || {};
  const inspectDate = inspector.date || Utilities.formatDate(now, CONFIG.TIMEZONE, 'yyyy-MM-dd');
  const roundLabel = inspector.round || inspector.shift || '-';
  const inspectorName = inspector.name || '-';
  const inspectorPos = inspector.position || '-';
  const reportKey = payload.reportKey || (inspectDate + '_' + roundLabel + '_' + now.getTime());
  const completedAt = payload.completedAt || now.toISOString();
  const normalCount = Number(payload.normalCount || 0);
  const issueCount = Number(payload.issueCount || 0);

  const checklist = payload.checklist || {};
  const sortedPointIds = Object.keys(checklist).sort(function(a, b) {
    return Number(a) - Number(b);
  });

  const issueSummaries = [];
  const photoLinks = [];
  const issueRows = [];

  sortedPointIds.forEach(function(pointId) {
    const item = checklist[pointId];
    if (!item) return;

    // อัปโหลดรูปภาพลง Google Drive และแทนที่ photoBase64 ด้วย photoUrl
    if (item.photoBase64) {
      const safeDate = inspectDate.replace(/[^0-9-]/g, '');
      const safeCode = (item.code || ('CHK-' + pointId)).replace(/[^A-Za-z0-9_-]/g, '');
      const fileName = safeDate + '_' + safeCode + '_P' + pointId + '_' + now.getTime() + '.jpg';
      const driveUrl = saveBase64Photo_(item.photoBase64, fileName);
      item.photoUrl = driveUrl;
      delete item.photoBase64;
    }

    if (item.status === 'ISSUE') {
      const titleText = '#' + pointId + ' ' + (item.title || item.code || '');
      const noteText = item.note ? ' (' + item.note + ')' : '';
      issueSummaries.push(titleText + noteText);

      if (item.photoUrl) {
        photoLinks.push(titleText + ': ' + item.photoUrl);
      }

      issueRows.push([
        now,
        reportKey,
        inspectDate,
        roundLabel,
        inspectorName,
        inspectorPos,
        Number(pointId),
        item.code || '',
        item.title || '',
        item.note || '',
        item.photoUrl || '',
        item.scannedAt || completedAt
      ]);
    }
  });

  const detailJson = JSON.stringify({
    round: roundLabel,
    reportKey: reportKey,
    completedAt: completedAt,
    checklist: checklist
  });

  // บันทึกแถวสรุปรอบตรวจลง Safety_Patrol_Log
  logSheet.appendRow([
    now,
    reportKey,
    inspectDate,
    roundLabel,
    inspectorName,
    inspectorPos,
    completedAt,
    total,
    scanned,
    normalCount,
    issueCount,
    'COMPLETED',
    issueSummaries.join('\n'),
    photoLinks.join('\n'),
    detailJson
  ]);

  // บันทึกรายการจุดที่พบประเด็นลง Safety_Patrol_Issues (ถ้ามี)
  if (issueRows.length > 0) {
    issueSheet
      .getRange(issueSheet.getLastRow() + 1, 1, issueRows.length, issueRows[0].length)
      .setValues(issueRows);
  }

  return {
    success: true,
    savedToSheet: true,
    issueSavedCount: issueRows.length,
    message: 'บันทึก ' + roundLabel + ' ลง Google Sheets สำเร็จ'
  };
}
