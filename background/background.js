chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === "start_sync") {
    // Reset state
    chrome.storage.local.set({
      scrapingState: { isScraping: true, page: 1, allOrders: [] }
    }, () => {
      // Find an existing Flipkart tab if we are not on one (e.g. from Dashboard)
      chrome.tabs.query({}, (tabs) => {
        let flipkartTab = tabs.find(t => t.url && t.url.includes("flipkart.com/account/orders"));
        if (!flipkartTab) flipkartTab = tabs.find(t => t.url && t.url.includes("flipkart.com"));

        if (flipkartTab) {
          // Switch to it so the user can see the progress overlay
          chrome.tabs.update(flipkartTab.id, { active: true });

          chrome.scripting.executeScript({
            target: { tabId: flipkartTab.id },
            files: ['scraper.js']
          });
          sendResponse({ status: "started" });
        } else {
          // No Flipkart tab open, create one and switch to it
          chrome.tabs.create(
            { url: "https://www.flipkart.com/account/orders", active: true },
            (newTab) => {
              // We'll let scraper.js handle everything, including its own persistence
              setTimeout(() => {
                chrome.scripting.executeScript({
                  target: { tabId: newTab.id },
                  files: ['scraper.js']
                });
              }, 4000);
            }
          );
          sendResponse({ status: "started_new_tab" });
        }
      });
    });
    return true; // Indicates async response
  } else if (request.action === "scraping_complete") {
    // Save data and open dashboard
    const newOrders = request.data;
    chrome.storage.local.get(["flipkartOrders", "scrapingTabId"], (result) => {
      const existingOrders = result.flipkartOrders || [];

      // Merge unique orders (upsert new data over old)
      const mergedMap = new Map();
      existingOrders.forEach(o => mergedMap.set(o.orderId, o));
      newOrders.forEach(o => mergedMap.set(o.orderId, o));

      const mergedOrders = Array.from(mergedMap.values());

      chrome.storage.local.set({ flipkartOrders: mergedOrders }, () => {
        chrome.tabs.query({}, (tabs) => {
          const dashboardTabs = tabs.filter(t => t.url && t.url.includes("dashboard.html"));
          if (dashboardTabs.length > 0) {
            chrome.tabs.sendMessage(dashboardTabs[0].id, { action: "refresh_dashboard" });
            chrome.tabs.update(dashboardTabs[0].id, { active: true });
          } else {
            chrome.tabs.create({ url: chrome.runtime.getURL("dashboard/dashboard.html") });
          }
        });
      });

      // If we created a background tab, close it
      if (result.scrapingTabId && sender.tab && sender.tab.id === result.scrapingTabId) {
        chrome.tabs.remove(result.scrapingTabId);
        chrome.storage.local.remove("scrapingTabId");
      }
    });

    // Reset state
    chrome.storage.local.set({
      scrapingState: { isScraping: false, page: 1, allOrders: [] }
    });
    sendResponse({ status: "saved" });
  } else if (request.action === "open_dashboard") {
    chrome.tabs.create({ url: chrome.runtime.getURL("dashboard/dashboard.html") });
    sendResponse({ status: "opened" });
  }
  return true;
});
