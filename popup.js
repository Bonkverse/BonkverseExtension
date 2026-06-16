const manifest = chrome.runtime.getManifest();
document.getElementById("status").innerHTML = `
  Extension is working!<br><br>
  Version: ${manifest.version}
`;