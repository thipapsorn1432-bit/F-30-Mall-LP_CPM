/**
 * F-30 MALL Safety Patrol - Google Apps Script Backend
 * รองรับ:
 * 1. บันทึกผลตรวจครบ 46 จุด ลงชีต Safety_Patrol_Log และแยกจุดพบปัญหาลง Safety_Patrol_Issues
 * 2. อัปโหลดรูปถ่ายจุดพบปัญหาลง Google Drive อัตโนมัติ
 * 3. ซิงค์สถานะการเดินตรวจ Real-Time ลงชีต Live_Patrol_Progress
 * 4. ส่งข้อมูล Real-Time และประวัติการตรวจย้อนหลังกลับไปยังหน้าเว็บผ่าน doGet
 */

const CONFIG = {
  SPREADSHEET_ID: 'https://docs.google.com/spreadsheets/d/1VIvAwQQz8OFGWZLoGi2jYIFKi46C9CADAdddEhgVP00/edit?usp=sharing',
  LOG_SHEET_NAME: 'Safety_Patrol_Log',
  ISSUE_SHEET_NAME: 'Safety_Patrol_Issues',
  LIVE_SHEET_NAME: 'Live_Patrol_Progress',
  DRIVE_FOLDER_NAME: 'F30_MALL_Safety_Patrol_Photos',
  TOTAL_POINTS: 46,
  TIMEZONE: 'Asia/Bangkok'
};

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

  // 1. ชีตบันทึกสรุปผลตรวจรายรอบ (Record)
  let logSheet = ss.getSheetByName(CONFIG.LOG_SHEET_NAME);
  if (!logSheet) logSheet = ss.insertSheet(CONFIG.LOG_SHEET_NAME);
  const logHeaders = [
    'Timestamp', 'Report Key', 'Date', 'Round / Shift', 'Inspector', 'Position',
    'Completed At', 'Total Points', 'Scanned', 'Normal', 'Issue', 'Status',
    'Issue Summary', 'Issue Photos', 'Detail JSON'
  ];
  if (logSheet.getLastRow() === 0) {
    logSheet.getRange(1, 1, 1, logHeaders.length).setValues([logHeaders]);
    logSheet.setFrozenRows(1);
  }

  // 2. ชีตบันทึกจุดที่พบประเด็น (แยกบรรทัดต่อจุด)
  let issueSheet = ss.getSheetByName(CONFIG.ISSUE_SHEET_NAME);
  if (!issueSheet) issueSheet = ss.insertSheet(CONFIG.ISSUE_SHEET_NAME);
  const issueHeaders = [
    'Timestamp', 'Report Key', 'Date', 'Round / Shift', 'Inspector', 'Position',
    'Point ID', 'Point Code', 'Point Title', 'Note', 'Photo URL', 'Scanned At'
  ];
  if (issueSheet.getLastRow() === 0) {
    issueSheet.getRange(1, 1, 1, issueHeaders.length).setValues([issueHeaders]);
    issueSheet.setFrozenRows(1);
  }

  // 3. ชีตติดตามความคืบหน้า Real-Time
  let liveSheet = ss.getSheetByName(CONFIG.LIVE_SHEET_NAME);
  if (!liveSheet) liveSheet = ss.insertSheet(CONFIG.LIVE_SHEET_NAME);
  const liveHeaders = [
    'Session Key', 'Date', 'Round / Shift', 'Inspector', 'Position',
    'Scanned', 'Total Points', 'Normal', 'Issue', 'Last Point',
    'Status', 'Updated At', 'Checklist JSON'
  ];
  if (liveSheet.getLastRow() === 0) {
    liveSheet.getRange(1, 1, 1, liveHeaders.length).setValues([liveHeaders]);
    liveSheet.setFrozenRows(1);
  }

  return { logSheet: logSheet, issueSheet: issueSheet, liveSheet: liveSheet };
}

function doGet(e) {
  try {
    const params = (e && e.parameter) ? e.parameter : {};
    const action = params.action || 'GET_DASHBOARD';

    if (action === 'GET_DASHBOARD') {
      const targetDate = params.date || Utilities.formatDate(new Date(), CONFIG.TIMEZONE, 'yyyy-MM-dd');
      const data = getDashboardData_(targetDate);
      return ContentService
        .createTextOutput(JSON.stringify(data))
        .setMimeType(ContentService.MimeType.JSON);
    }

    return ContentService
      .createTextOutput(JSON.stringify({ success: true, service: 'F-30 MALL Safety Patrol API' }))
      .setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return ContentService
      .createTextOutput(JSON.stringify({ success: false, message: err.message }))
      .setMimeType(ContentService.MimeType.JSON);
  }
}

function doPost(e) {
  try {
    const raw = (e && e.postData && e.postData.contents) ? e.postData.contents : '{}';
    const body = JSON.parse(raw);

    if (body.action === 'SYNC_PROGRESS' && body.payload) {
      const syncRes = syncLiveProgress_(body.payload);
      return ContentService
        .createTextOutput(JSON.stringify(syncRes))
        .setMimeType(ContentService.MimeType.JSON);
    }

    if (body.action === 'SAVE_INSPECTION' && body.payload) {
      const saveRes = saveInspection_(body.payload);
      return ContentService
        .createTextOutput(JSON.stringify(saveRes))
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

function getDashboardData_(targetDate) {
  const sheets = setupSheets();
  const liveSheet = sheets.liveSheet;
  const logSheet = sheets.logSheet;

  // อ่านข้อมูล Real-Time Progress
  const liveValues = liveSheet.getDataRange().getValues();
  const liveList = [];
  for (let i = 1; i < liveValues.length; i++) {
    const r = liveValues[i];
    const rowDate = r[1] instanceof Date
      ? Utilities.formatDate(r[1], CONFIG.TIMEZONE, 'yyyy-MM-dd')
      : String(r[1] || '');

    if (rowDate === targetDate) {
      let parsedChecklist = {};
      try {
        parsedChecklist = r[12] ? JSON.parse(r[12]) : {};
      } catch (err) {
        parsedChecklist = {};
      }
      liveList.push({
        sessionKey: String(r[0] || ''),
        date: rowDate,
        round: String(r[2] || ''),
        inspector: String(r[3] || ''),
        position: String(r[4] || ''),
        scanned: Number(r[5] || 0),
        total: Number(r[6] || CONFIG.TOTAL_POINTS),
        normal: Number(r[7] || 0),
        issue: Number(r[8] || 0),
        lastPoint: String(r[9] || '-'),
        status: String(r[10] || 'IN_PROGRESS'),
        updatedAt: String(r[11] || ''),
        checklist: parsedChecklist
      });
    }
  }

  // อ่านประวัติการตรวจที่ส่งครบแล้ว (ล่าสุด 60 รายการ)
  const logValues = logSheet.getDataRange().getValues();
  const records = [];
  const startIdx = Math.max(1, logValues.length - 60);
  for (let j = logValues.length - 1; j >= startIdx; j--) {
    const row = logValues[j];
    const recDate = row[2] instanceof Date
      ? Utilities.formatDate(row[2], CONFIG.TIMEZONE, 'yyyy-MM-dd')
      : String(row[2] || '');
    const completedDisplay = row[6] instanceof Date
      ? Utilities.formatDate(row[6], CONFIG.TIMEZONE, 'dd/MM/yyyy HH:mm')
      : String(row[6] || '');

    records.push({
      reportKey: String(row[1] || ''),
      date: recDate,
      round: String(row[3] || ''),
      inspector: String(row[4] || ''),
      position: String(row[5] || ''),
      completedAt: completedDisplay,
      total: Number(row[7] || CONFIG.TOTAL_POINTS),
      scanned: Number(row[8] || 0),
      normal: Number(row[9] || 0),
      issue: Number(row[10] || 0),
      status: String(row[11] || 'COMPLETED'),
      issueSummary: String(row[12] || ''),
      issuePhotos: String(row[13] || '')
    });
  }

  return {
    success: true,
    serverTime: Utilities.formatDate(new Date(), CONFIG.TIMEZONE, 'HH:mm:ss'),
    targetDate: targetDate,
    liveRounds: liveList,
    records: records
  };
}

function syncLiveProgress_(payload) {
  const sheets = setupSheets();
  const liveSheet = sheets.liveSheet;
  const now = new Date();
  const timeStr = Utilities.formatDate(now, CONFIG.TIMEZONE, 'HH:mm:ss');

  const inspector = payload.inspector || {};
  const inspectDate = inspector.date || Utilities.formatDate(now, CONFIG.TIMEZONE, 'yyyy-MM-dd');
  const roundLabel = inspector.round || inspector.shift || '-';
  const sessionKey = inspectDate + '__' + roundLabel;

  const checklist = payload.checklist || {};
  const uploadedPhotos = {};

  // อัปโหลดรูปใหม่ขึ้น Drive ทันทีที่ถ่าย เพื่อไม่ให้ค้างตอนส่งรอบ
  Object.keys(checklist).forEach(function(pointId) {
    const item = checklist[pointId];
    if (item && item.photoBase64) {
      const safeDate = inspectDate.replace(/[^0-9-]/g, '');
      const safeCode = (item.code || ('CHK-' + pointId)).replace(/[^A-Za-z0-9_-]/g, '');
      const fileName = safeDate + '_' + safeCode + '_P' + pointId + '_' + now.getTime() + '.jpg';
      const driveUrl = saveBase64Photo_(item.photoBase64, fileName);
      if (driveUrl) {
        item.photoUrl = driveUrl;
        uploadedPhotos[pointId] = driveUrl;
      }
      delete item.photoBase64;
    }
  });

  const rowData = [
    sessionKey,
    inspectDate,
    roundLabel,
    inspector.name || '-',
    inspector.position || '-',
    Number(payload.scannedCount || 0),
    Number(payload.totalPoints || CONFIG.TOTAL_POINTS),
    Number(payload.normalCount || 0),
    Number(payload.issueCount || 0),
    payload.lastPointLabel || '-',
    payload.status || 'IN_PROGRESS',
    timeStr,
    JSON.stringify(checklist)
  ];

  const data = liveSheet.getDataRange().getValues();
  let targetRow = -1;
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][0]) === sessionKey) {
      targetRow = i + 1;
      break;
    }
  }

  if (targetRow > 0) {
    liveSheet.getRange(targetRow, 1, 1, rowData.length).setValues([rowData]);
  } else {
    liveSheet.appendRow(rowData);
  }

  return {
    success: true,
    updatedAt: timeStr,
    uploadedPhotos: uploadedPhotos
  };
}

function saveInspection_(payload) {
  if (!payload) throw new Error('ไม่พบข้อมูลการตรวจ');

  const total = Number(payload.totalPoints || CONFIG.TOTAL_POINTS);
  const scanned = Number(payload.scannedCount || 0);
  if (total !== CONFIG.TOTAL_POINTS || scanned !== CONFIG.TOTAL_POINTS) {
    throw new Error('ยังตรวจไม่ครบ ' + CONFIG.TOTAL_POINTS + ' จุด (' + scanned + '/' + total + ')');
  }

  const sheets = setupSheets();
  const logSheet = sheets.logSheet;
  const issueSheet = sheets.issueSheet;

  const now = new Date();
  const inspector = payload.inspector || {};
  const inspectDate = inspector.date || Utilities.formatDate(now, CONFIG.TIMEZONE, 'yyyy-MM-dd');
  const roundLabel = inspector.round || inspector.shift || '-';
  const inspectorName = inspector.name || '-';
  const inspectorPos = inspector.position || '-';
  const reportKey = payload.reportKey || (inspectDate + '_' + roundLabel + '_' + now.getTime());
  const completedAt = Utilities.formatDate(now, CONFIG.TIMEZONE, 'dd/MM/yyyy HH:mm:ss');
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

  if (issueRows.length > 0) {
    issueSheet
      .getRange(issueSheet.getLastRow() + 1, 1, issueRows.length, issueRows[0].length)
      .setValues(issueRows);
  }

  // อัปเดตสถานะใน Real-Time Sheet ว่าส่งครบแล้ว
  syncLiveProgress_({
    inspector: inspector,
    scannedCount: scanned,
    totalPoints: total,
    normalCount: normalCount,
    issueCount: issueCount,
    lastPointLabel: 'ตรวจครบ 46/46 จุดแล้ว',
    status: 'COMPLETED',
    checklist: checklist
  });

  return {
    success: true,
    savedToSheet: true,
    issueSavedCount: issueRows.length,
    message: 'บันทึก ' + roundLabel + ' ลง Google Sheets สำเร็จ'
  };
}
