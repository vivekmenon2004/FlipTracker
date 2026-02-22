document.addEventListener('DOMContentLoaded', () => {
    const syncBtn = document.getElementById('syncBtn');
    const viewBtn = document.getElementById('viewBtn');
    const statusEl = document.getElementById('status');

    syncBtn.addEventListener('click', () => {
        statusEl.textContent = "Starting sync... Please don't close the browser.";
        syncBtn.disabled = true;
        syncBtn.style.opacity = '0.7';

        chrome.runtime.sendMessage({ action: "start_sync" }, (response) => {
            if (response && response.status === "started") {
                statusEl.textContent = "Scraping started on this page. Check the progress overlay!";
            } else if (response && response.status === "started_new_tab") {
                statusEl.textContent = "Opened Flipkart in a new tab to sync. Please switch to it and wait.";
            } else {
                statusEl.textContent = "Error starting sync. Make sure you are logged into Flipkart.";
                syncBtn.disabled = false;
                syncBtn.style.opacity = '1';
            }
        });
    });

    viewBtn.addEventListener('click', () => {
        chrome.runtime.sendMessage({ action: "open_dashboard" });
    });
});
