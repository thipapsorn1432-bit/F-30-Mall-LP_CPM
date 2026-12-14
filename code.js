var SHEET_LIVE = "Live_Status";
var SHEET_RECORDS = "Inspection_Records";
var PHOTO_FOLDER_NAME = "F30_Safety_Patrol_Photos";

function getOrCreateSheets() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();

  var liveSheet = ss.getSheetByName(SHEET_LIVE);
  if (!liveSheet) {
    liveSheet = ss.insertSheet(SHEET_LIVE);
    liveSheet.appendRow([
      "date", "round", "inspector", "position", "scanned", "total",
      "normal", "issue", "lastPoint", "status", "updatedAt", "checklistJson"
    ]);
  }

  var recSheet = ss.getSheetByName(SHEET_RECORDS);
  if (!recSheet) {
    recSheet = ss.insertSheet(SHEET_RECORDS);
    recSheet.appendRow([
      "reportKey", "date", "round", "inspector", "position", "completedAt",
      "scanned", "total", "normal", "issue", "issueSummary", "issuePhotos", "checklistJson"
    ]);
  }

  return { liveSheet: liveSheet, recSheet: recSheet };
}

function getPhotoFolder() {
  var folders = DriveApp.getFoldersByName(PHOTO_FOLDER_NAME);
  if (folders.hasNext()) {
    return folders.next();
  }
  return DriveApp.createFolder(PHOTO_FOLDER_NAME);
}

function uploadBase64Photo(base64DataUrl, fileName) {
  try {
    if (!base64DataUrl || String(base64DataUrl).indexOf("base64,") === -1) {
      return "";
    }
    var parts = String(base64DataUrl).split("base64,");
    var mimeMatch = parts[0].match(/data:(.*?);/);
    var mimeType = mimeMatch ? mimeMatch[1] : "image/jpeg";
    var bytes = Utilities.base64Decode(parts[1]);
    var blob = Utilities.newBlob(bytes, mimeType, fileName);
    var folder = getPhotoFolder();
    var file = folder.createFile(blob);
    file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
    return file.getUrl();
  } catch (err) {
    return "";
  }
}

function formatDateCell(val) {
  if (!val) return "";
  if (val instanceof Date) {
    return Utilities.formatDate(val, "Asia/Bangkok", "yyyy-MM-dd");
  }
  return String(val).trim();
}

function formatTimeCell(val) {
  if (!val) return "";
  if (val instanceof Date) {
    return Utilities.formatDate(val, "Asia/Bangkok", "yyyy-MM-dd HH:mm");
  }
  return String(val).trim();
}

function jsonResponse(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function doGet(e) {
  try {
    var params = (e && e.parameter) ? e.parameter : {};
    var targetDate = params.date ? String(params.date).trim() : Utilities.formatDate(new Date(), "Asia/Bangkok", "yyyy-MM-dd");
    var sheets = getOrCreateSheets();

    // 1. ดึงสถานะ Real-Time ประจำวันที่เลือก
    var liveData = sheets.liveSheet.getDataRange().getValues();
    var liveRounds = [];
    for (var i = 1; i < liveData.length; i++) {
      var row = liveData[i];
      var rDate = formatDateCell(row[0]);
      if (rDate === targetDate) {
        var parsedChecklist = {};
        try {
          if (row[11]) parsedChecklist = JSON.parse(row[11]);
        } catch (err) {}

        liveRounds.push({
          date: rDate,
          round: String(row[1] || ""),
          inspector: String(row[2] || ""),
          position: String(row[3] || ""),
          scanned: Number(row[4] || 0),
          total: Number(row[5] || 46),
          normal: Number(row[6] || 0),
          issue: Number(row[7] || 0),
          lastPoint: String(row[8] || "-"),
          status: String(row[9] || "IN_PROGRESS"),
          updatedAt: formatTimeCell(row[10]),
          checklist: parsedChecklist
        });
      }
    }

    // 2. ดึงประวัติการบันทึกย้อนหลังทั้งหมด (จากใหม่ไปเก่า)
    var recData = sheets.recSheet.getDataRange().getValues();
    var records = [];
    for (var j = recData.length - 1; j >= 1; j--) {
      var r = recData[j];
      if (!r[1] && !r[2]) continue;
      records.push({
        reportKey: String(r[0] || ("ROW_" + j)),
        date: formatDateCell(r[1]),
        round: String(r[2] || ""),
        inspector: String(r[3] || ""),
        position: String(r[4] || ""),
        completedAt: formatTimeCell(r[5]),
        scanned: Number(r[6] || 0),
        total: Number(r[7] || 46),
        normal: Number(r[8] || 0),
        issue: Number(r[9] || 0),
        issueSummary: String(r[10] || ""),
        issuePhotos: String(r[11] || "")
      });
    }

    return jsonResponse({
      success: true,
      serverTime: Utilities.formatDate(new Date(), "Asia/Bangkok", "HH:mm:ss"),
      liveRounds: liveRounds,
      records: records
    });
  } catch (err) {
    return jsonResponse({ success: false, message: err.toString() });
  }
}

function doPost(e) {
  // ล็อกคิวการทำงานป้องกันข้อมูลชนกันเมื่อมีหลายคนกดบันทึกพร้อมกัน
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);

  try {
    var raw = (e && e.postData && e.postData.contents) ? e.postData.contents : "{}";
    var req = JSON.parse(raw);
    var action = req.action || "";
    var payload = req.payload || {};

    if (action === "SYNC_PROGRESS") {
      return handleSyncProgress(payload);
    } else if (action === "SAVE_INSPECTION") {
      return handleSaveInspection(payload);
    }

    return jsonResponse({ success: false, message: "Unknown action: " + action });
  } catch (err) {
    return jsonResponse({ success: false, message: err.toString() });
  } finally {
    lock.releaseLock();
  }
}

function handleSyncProgress(payload) {
  var sheets = getOrCreateSheets();
  var liveSheet = sheets.liveSheet;
  var ins = payload.inspector || {};
  var dateStr = String(ins.date || "").trim();
  var roundStr = String(ins.round || "").trim();
  var inspectorName = String(ins.name || "");
  var positionStr = String(ins.position || "");
  var totalPoints = Number(payload.totalPoints || 46);
  var nowStr = Utilities.formatDate(new Date(), "Asia/Bangkok", "yyyy-MM-dd HH:mm:ss");

  var data = liveSheet.getDataRange().getValues();
  var targetRowIndex = -1;
  var existingChecklist = {};

  for (var i = 1; i < data.length; i++) {
    if (formatDateCell(data[i][0]) === dateStr && String(data[i][1]).trim() === roundStr) {
      targetRowIndex = i + 1;
      try {
        if (data[i][11]) existingChecklist = JSON.parse(data[i][11]);
      } catch (err) {}
      break;
    }
  }

  // ผสานจุดตรวจจากเครื่องเดิม + เครื่องที่ส่งเข้ามาใหม่ (ไม่ทับจุดของเพื่อนร่วมทีม)
  var mergedChecklist = {};
  Object.keys(existingChecklist).forEach(function(k) {
    mergedChecklist[k] = existingChecklist[k];
  });

  var incomingChecklist = payload.checklist || {};
  var uploadedPhotos = {};

  Object.keys(incomingChecklist).forEach(function(pid) {
    var item = incomingChecklist[pid];
    if (!item || !item.scanned) return;

    var prevItem = mergedChecklist[pid] || {};
    var finalItem = {
      code: item.code || prevItem.code || "",
      title: item.title || prevItem.title || "",
      scanned: true,
      status: item.status || prevItem.status || "NORMAL",
      note: (item.note !== undefined) ? item.note : (prevItem.note || ""),
      scannedAt: item.scannedAt || prevItem.scannedAt || "",
      scannedBy: item.scannedBy || prevItem.scannedBy || inspectorName,
      photoUrl: item.photoUrl || prevItem.photoUrl || "",
      photoBase64: ""
    };

    if (finalItem.status === "NORMAL") {
      finalItem.photoUrl = "";
    } else if (item.photoBase64) {
      var fileName = "F30_" + dateStr + "_P" + pid + "_" + Date.now() + ".jpg";
      var url = uploadBase64Photo(item.photoBase64, fileName);
      if (url) {
        finalItem.photoUrl = url;
        uploadedPhotos[pid] = url;
      }
    }

    mergedChecklist[pid] = finalItem;
  });

  // นับยอดรวมใหม่หลังผสานจุดตรวจทั้งหมด
  var scannedCount = 0;
  var issueCount = 0;
  Object.keys(mergedChecklist).forEach(function(k) {
    if (mergedChecklist[k] && mergedChecklist[k].scanned) {
      scannedCount++;
      if (mergedChecklist[k].status === "ISSUE") {
        issueCount++;
      }
    }
  });
  var normalCount = scannedCount - issueCount;
  var statusStr = (scannedCount >= totalPoints) ? "READY_TO_SUBMIT" : "IN_PROGRESS";
  var lastPointLabel = String(payload.lastPointLabel || "-");
  var checklistJsonStr = JSON.stringify(mergedChecklist);
  if (checklistJsonStr.length > 48000) {
    checklistJsonStr = "{}";
  }

  var rowValues = [
    dateStr, roundStr, inspectorName, positionStr, scannedCount, totalPoints,
    normalCount, issueCount, lastPointLabel, statusStr, nowStr, checklistJsonStr
  ];

  if (targetRowIndex > 0) {
    liveSheet.getRange(targetRowIndex, 1, 1, rowValues.length).setValues([rowValues]);
  } else {
    liveSheet.appendRow(rowValues);
  }

  return jsonResponse({
    success: true,
    mergedChecklist: mergedChecklist,
    uploadedPhotos: uploadedPhotos,
    scannedCount: scannedCount
  });
}

function handleSaveInspection(payload) {
  var sheets = getOrCreateSheets();
  var liveSheet = sheets.liveSheet;
  var recSheet = sheets.recSheet;

  var ins = payload.inspector || {};
  var dateStr = String(ins.date || "").trim();
  var roundStr = String(ins.round || "").trim();
  var inspectorName = String(ins.name || "");
  var positionStr = String(ins.position || "");
  var isRetro = Boolean(payload.isRetroactive);
  var reportKey = String(payload.reportKey || (dateStr + "_" + roundStr + "_" + Date.now()));
  var completedAtStr = Utilities.formatDate(new Date(), "Asia/Bangkok", "yyyy-MM-dd HH:mm");

  // หากไม่ใช่บันทึกย้อนหลัง ให้ดึงจุดที่ทีมช่วยกันสแกนใน Live_Status มารวมด้วยเพื่อความครบถ้วน
  var finalChecklist = {};
  var liveData = liveSheet.getDataRange().getValues();
  var liveRowIndex = -1;

  if (!isRetro) {
    for (var i = 1; i < liveData.length; i++) {
      if (formatDateCell(liveData[i][0]) === dateStr && String(liveData[i][1]).trim() === roundStr) {
        liveRowIndex = i + 1;
        try {
          if (liveData[i][11]) finalChecklist = JSON.parse(liveData[i][11]);
        } catch (err) {}
        break;
      }
    }
  }

  var incoming = payload.checklist || {};
  Object.keys(incoming).forEach(function(pid) {
    var item = incoming[pid];
    if (!item || !item.scanned) return;
    var prev = finalChecklist[pid] || {};
    var mergedItem = {
      code: item.code || prev.code || "",
      title: item.title || prev.title || "",
      scanned: true,
      status: item.status || prev.status || "NORMAL",
      note: (item.note !== undefined) ? item.note : (prev.note || ""),
      scannedAt: item.scannedAt || prev.scannedAt || "",
      scannedBy: item.scannedBy || prev.scannedBy || inspectorName,
      photoUrl: item.photoUrl || prev.photoUrl || "",
      photoBase64: ""
    };

    if (mergedItem.status === "ISSUE" && !mergedItem.photoUrl && item.photoBase64) {
      var url = uploadBase64Photo(item.photoBase64, "F30_" + dateStr + "_P" + pid + "_" + Date.now() + ".jpg");
      if (url) mergedItem.photoUrl = url;
    }
    finalChecklist[pid] = mergedItem;
  });

  var pointIds = Object.keys(finalChecklist).map(Number).sort(function(a, b) { return a - b; });
  var scannedCount = 0;
  var issueCount = 0;
  var issueLines = [];
  var photoLines = [];

  pointIds.forEach(function(pid) {
    var it = finalChecklist[pid];
    if (it && it.scanned) {
      scannedCount++;
      if (it.status === "ISSUE") {
        issueCount++;
        var notePart = it.note ? (": " + it.note) : "";
        var byPart = it.scannedBy ? (" [ผู้ตรวจ: " + it.scannedBy + "]") : "";
        issueLines.push("#" + pid + " " + it.title + notePart + byPart);
        if (it.photoUrl) {
          photoLines.push("#" + pid + " " + it.title + ": " + it.photoUrl);
        }
      }
    }
  });

  var totalPoints = Number(payload.totalPoints || 46);
  var normalCount = scannedCount - issueCount;
  var issueSummaryStr = issueLines.join("\n");
  var issuePhotosStr = photoLines.join("\n");
  var cleanJson = JSON.stringify(finalChecklist);
  if (cleanJson.length > 48000) cleanJson = "{}";

  recSheet.appendRow([
    reportKey, dateStr, roundStr, inspectorName, positionStr, completedAtStr,
    scannedCount, totalPoints, normalCount, issueCount, issueSummaryStr, issuePhotosStr, cleanJson
  ]);

  // อัปเดตสถานะใน Live_Status เป็น COMPLETED
  if (!isRetro) {
    var liveRowVals = [
      dateStr, roundStr, inspectorName, positionStr, scannedCount, totalPoints,
      normalCount, issueCount, "ส่งผลตรวจเรียบร้อย (" + completedAtStr + ")", "COMPLETED", completedAtStr, cleanJson
    ];
    if (liveRowIndex > 0) {
      liveSheet.getRange(liveRowIndex, 1, 1, liveRowVals.length).setValues([liveRowVals]);
    } else {
      liveSheet.appendRow(liveRowVals);
    }
  }

  return jsonResponse({
    success: true,
    message: "บันทึกผลการตรวจรอบ " + roundStr + " ลง Google Sheets เรียบร้อยแล้ว"
  });
}
