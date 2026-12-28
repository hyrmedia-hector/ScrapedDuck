const https = require('https');

function fetchJSON(url) {
  return new Promise((resolve, reject) => {
    https.get(url, (res) => {
      let body = "";
      res.on("data", (chunk) => { body += chunk; });
      res.on("end", () => {
        try { resolve(JSON.parse(body)); }
        catch (e) { reject(e); }
      });
    }).on("error", reject);
  });
}

// combinedetails.js publishes each payload directly under extraData[block].
function findBackup(events, id, block) {
  return events.find(e => e.eventID == id)?.extraData?.[block];
}

module.exports = { fetchJSON, findBackup };
