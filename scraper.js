(async function () {
    const sleep = (ms) => new Promise(r => setTimeout(r, ms));

    // Ensure we are on the orders page
    if (!window.location.href.includes('/account/orders')) {
        alert("FlipTracker: Please navigate to Flipkart > Orders first, then click Sync My Data again.");
        window.location.href = "https://www.flipkart.com/account/orders";
        return;
    }

    const state = { allOrders: [] };

    // Overlay to prevent user from clicking
    const showProgress = (msg) => {
        let div = document.getElementById('flip-tracker-progress');
        if (!div) {
            div = document.createElement('div');
            div.id = 'flip-tracker-progress';
            Object.assign(div.style, {
                position: 'fixed', top: '0', left: '0', width: '100vw', height: '100vh',
                backgroundColor: 'rgba(0, 0, 0, 0.7)', color: '#fff',
                display: 'flex', justifyContent: 'center', alignItems: 'center',
                zIndex: '999999', fontFamily: 'Roboto, Arial, sans-serif',
                fontWeight: 'bold', fontSize: '24px', textAlign: 'center'
            });
            document.body.appendChild(div);
        }
        div.innerText = msg;
    };

    showProgress(`FlipTracker: Sync started... please wait.`);

    // Helper to extract orders from the parsed DOM
    function extractOrders(filterName) {
        let links = Array.from(document.querySelectorAll('a[href*="/order_details"]'));
        let newCount = 0;

        // Try to determine the year context from filterName
        let yearContext = null;
        if (filterName && filterName.match(/^20\d{2}$/)) {
            yearContext = filterName;
        }

        for (const link of links) {
            const href = link.getAttribute('href');
            const orderIdMatch = href.match(/order_id=([^&]+)/);
            if (!orderIdMatch) continue;

            const orderId = orderIdMatch[1];
            if (state.allOrders.some(o => o.orderId === orderId)) continue; // skip duplicates

            let container = link;
            let containerAttempts = 0;
            let price = null;
            let title = "Unknown Item";
            let dateStr = "Unknown Date";
            let status = "Unknown"; // New field

            while (container && containerAttempts < 6) {
                container = container.parentElement;
                if (!container) break;

                const textContent = container.textContent;
                const priceMatch = textContent.match(/₹\s?([\d,]+(?:\.\d{2})?)/);

                if (priceMatch) {
                    price = parseFloat(priceMatch[1].replace(/,/g, ''));

                    const dateMatch = textContent.match(/(Delivered|Ordered|Cancelled|Returned)[\s\w]*on\s([A-Za-z]{3}\s\d{1,2}(?:,\s\d{4})?)/i);
                    if (dateMatch) {
                        status = dateMatch[1];
                        dateStr = dateMatch[2];
                    } else {
                        const altDate = textContent.match(/([A-Za-z]{3}\s\d{1,2}(?:,\s\d{4})?)/);
                        if (altDate) dateStr = altDate[1];

                        // Try to guess status if date matched but not status word
                        if (textContent.includes("Cancelled")) status = "Cancelled";
                        else if (textContent.includes("Returned")) status = "Returned";
                        else if (textContent.includes("Delivered")) status = "Delivered";
                        else if (textContent.includes("Ordered")) status = "Ordered";
                    }

                    // Append year if it's missing (e.g. "Jan 12")
                    if (dateStr !== "Unknown Date" && !dateStr.includes(",")) {
                        let y = yearContext ? yearContext : new Date().getFullYear();
                        dateStr = `${dateStr}, ${y}`;
                    }

                    const possibleTitles = container.querySelectorAll('span');
                    for (const span of possibleTitles) {
                        if (span.textContent.length > 5 && !span.textContent.includes('₹') && !span.textContent.includes('Delivered') && !span.textContent.includes('Returned') && !span.textContent.includes('Cancelled')) {
                            title = span.textContent.trim();
                            break;
                        }
                    }

                    state.allOrders.push({ orderId, price, dateStr, title, status });
                    newCount++;
                    break;
                }
                containerAttempts++;
            }
        }
        return newCount;
    }

    // Helper to find the dynamic "Next" button in the SPA
    function findNextButton() {
        let spans = Array.from(document.querySelectorAll('span, a, div')).filter(s => {
            let txt = s.textContent.trim().toUpperCase();
            return txt === 'NEXT' || txt === 'NEXT PAGE';
        });
        if (spans.length > 0) {
            let el = spans[0];
            return el.closest('a') || el.closest('button') || el;
        }
        return null;
    }

    // Helper to find Year Filter labels (2024, 2023, 2022, 2021, Older)
    function getYearFilterLabels() {
        let labels = Array.from(document.querySelectorAll('label, div')).filter(el => {
            // Must have only text or very simple children to avoid selecting massive containers
            if (el.children.length > 2) return false;
            let txt = el.textContent.trim();
            return txt.match(/^20\d{2}$/) || txt === 'Older';
        });

        // Deduplicate
        let unique = {};
        let result = [];
        for (let l of labels) {
            let t = l.textContent.trim();
            if (!unique[t]) {
                unique[t] = true;
                result.push({ el: l, text: t });
            }
        }
        return result;
    }

    // Scrape all pages for a selected filter
    async function scrapeAllPagesForCurrentView(filterName) {
        let hasNext = true;
        let pageNum = 1;

        while (hasNext) {
            showProgress(`FlipTracker: Extracting orders for ${filterName}\n(Page ${pageNum})\n\nTotal Collected: ${state.allOrders.length}\n\nPlease don't click anything.`);

            // Wait for items to settle if there's any lazy loading
            for (let scroll = 0; scroll < 3; scroll++) {
                window.scrollBy(0, 800);
                await sleep(500);
            }

            let found = extractOrders(filterName);
            await chrome.storage.local.set({ scrapingState: state }); // incremental save

            let nextBtn = findNextButton();
            if (nextBtn && found > 0) {
                pageNum++;
                nextBtn.click();
                await sleep(3500); // Wait for React to mount next page
            } else {
                hasNext = false;
            }
        }
    }

    // 1. Gather all potential year filters
    let yearFilters = getYearFilterLabels();
    let filterTexts = yearFilters.map(f => f.text);

    // We scroll back to top to ensure clean view
    window.scrollTo(0, 0);

    if (filterTexts.length > 0) {
        showProgress(`FlipTracker: Found ${filterTexts.length} time filters. Starting lifetime data scan...`);

        // Scan all years!
        for (let i = 0; i < filterTexts.length; i++) {
            let txt = filterTexts[i];

            // Re-fetch the elements because React unmounts them during navigation
            let currentFilters = getYearFilterLabels();
            let targetFilter = currentFilters.find(f => f.text === txt);

            if (targetFilter) {
                showProgress(`FlipTracker: Clicking filter ${txt}...`);
                targetFilter.el.click();
                await sleep(4000); // Wait for the new year's orders to load
                await scrapeAllPagesForCurrentView(txt);
            }
        }
    } else {
        // Fallback if no filters are found
        showProgress(`FlipTracker: No year filters found, scraping visible pages...`);
        await scrapeAllPagesForCurrentView("recent");
    }

    // Finished
    showProgress(`FlipTracker: Complete!\nFinal Order Count: ${state.allOrders.length}\nOpening Dashboard...`);

    await sleep(2000); // Let user read message
    let div = document.getElementById('flip-tracker-progress');
    if (div) div.remove(); // Remove overlay so page is usable again

    chrome.runtime.sendMessage({
        action: "scraping_complete",
        data: state.allOrders
    });
})();
