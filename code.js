function doPost(e) {
  var lock = LockService.getScriptLock();
  // รอคิวสูงสุด 10 วินาทีหากมีเครื่องอื่นกำลังบันทึกพร้อมกัน
  lock.waitLock(10000); 

  try {
    // --- โค้ดรับค่า JSON และบันทึกลง Google Sheets เดิมของคุณ ---
    var data = JSON.parse(e.postData.contents);
    // ... (โค้ดเดิมทั้งหมด) ...

  } catch (err) {
    return ContentService.createTextOutput(
      JSON.stringify({ success: false, message: err.toString() })
    ).setMimeType(ContentService.MimeType.JSON);
  } finally {
    // ปลดล็อกให้เครื่องถัดไปทำงานต่อทันที
    lock.releaseLock();
  }
}
