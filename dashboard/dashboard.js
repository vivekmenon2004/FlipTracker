document.addEventListener('DOMContentLoaded', () => {
    const totalSpentEl = document.getElementById('totalSpent');
    const totalOrdersEl = document.getElementById('totalOrders');
    const avgOrderEl = document.getElementById('avgOrder');
    const biggestOrderEl = document.getElementById('biggestOrder');
    const lastSyncedEl = document.getElementById('lastSynced');
    const ordersList = document.getElementById('ordersList');
    const cancelledList = document.getElementById('cancelledOrdersList');
    const completedCount = document.getElementById('completedCount');
    const cancelledCount = document.getElementById('cancelledCount');
    const resyncBtn = document.getElementById('resyncBtn');
    const filterBtns = document.querySelectorAll('.filter-btn');

    let allOrders = [];
    let monthlyChart = null;
    let topOrdersChart = null;

    // ── Resync ──
    resyncBtn.addEventListener('click', () => {
        resyncBtn.innerText = '⟳ Syncing...';
        resyncBtn.disabled = true;
        chrome.runtime.sendMessage({ action: 'start_sync' }, () => {
            // Button will be re-enabled when refresh_dashboard message arrives
        });
    });

    // ── Filter buttons ──
    filterBtns.forEach(btn => {
        btn.addEventListener('click', (e) => {
            filterBtns.forEach(b => b.classList.remove('active'));
            e.target.classList.add('active');
            applyFilter(e.target.getAttribute('data-range'));
        });
    });

    // ── Load stored orders ──
    chrome.storage.local.get(['flipkartOrders', 'lastSynced'], (result) => {
        allOrders = result.flipkartOrders || [];
        lastSyncedEl.innerText = result.lastSynced
            ? `Last Synced: ${new Date(result.lastSynced).toLocaleString()}`
            : 'Never Synced';
        applyFilter('all');
    });

    // ── Robust date parser ──
    function parseDate(str) {
        if (!str) return new Date(0);
        let d = new Date(str);
        if (!isNaN(d)) return d;
        d = new Date(`${str}, ${new Date().getFullYear()}`);
        return isNaN(d) ? new Date(0) : d;
    }

    // ── Filter ──
    function applyFilter(range) {
        if (range === 'all') { renderDashboard(allOrders); return; }
        const cutoff = new Date();
        cutoff.setMonth(cutoff.getMonth() - parseInt(range));
        renderDashboard(allOrders.filter(o => parseDate(o.dateStr) >= cutoff));
    }

    // ── Order card HTML ──
    function createOrderCard(order) {
        const card = document.createElement('div');
        card.className = 'order-card';

        let safeStatus = (order.status || 'unknown').toLowerCase().trim();
        if (!['delivered', 'ordered', 'cancelled', 'returned'].includes(safeStatus)) safeStatus = 'unknown';

        card.innerHTML = `
            <div class="order-info">
                <div class="order-title">${order.title || 'Unknown Item'}</div>
                <div class="order-meta">
                    <span>${order.dateStr || '—'}</span>
                    <span>•</span>
                    <span>ID: ${order.orderId}</span>
                </div>
            </div>
            <div class="order-right">
                <div class="order-status status-${safeStatus}">${order.status || 'Unknown'}</div>
                <div class="order-amount">₹${(order.price || 0).toLocaleString('en-IN')}</div>
            </div>
        `;
        return card;
    }

    // ── Render everything ──
    function renderDashboard(orders) {
        // Clear lists
        ordersList.innerHTML = '';
        cancelledList.innerHTML = '';

        if (orders.length === 0) {
            totalSpentEl.innerText = '₹0';
            totalOrdersEl.innerText = '0';
            avgOrderEl.innerText = '₹0';
            biggestOrderEl.innerText = '₹0';
            completedCount.innerText = '0';
            cancelledCount.innerText = '0';
            destroyCharts();
            ordersList.innerHTML = '<div class="empty-state">No orders synced yet. Click "Resync Orders" to get started.</div>';
            cancelledList.innerHTML = '<div class="empty-state">No cancelled orders found.</div>';
            return;
        }

        // Split
        const completed = orders.filter(o => o.status !== 'Cancelled' && o.status !== 'Returned');
        const cancelled = orders.filter(o => o.status === 'Cancelled' || o.status === 'Returned');

        // Sort newest first
        const byDate = (a, b) => parseDate(b.dateStr) - parseDate(a.dateStr);
        completed.sort(byDate);
        cancelled.sort(byDate);

        // Stats
        let totalSpent = 0;
        const monthlyData = {};

        completed.forEach(order => {
            totalSpent += order.price || 0;
            const d = parseDate(order.dateStr);
            const key = `${d.toLocaleString('default', { month: 'short' })} ${d.getFullYear()}`;
            monthlyData[key] = (monthlyData[key] || 0) + (order.price || 0);
            ordersList.appendChild(createOrderCard(order));
        });

        if (completed.length === 0) {
            ordersList.innerHTML = '<div class="empty-state">No completed orders in this range.</div>';
        }

        cancelled.forEach(order => cancelledList.appendChild(createOrderCard(order)));
        if (cancelled.length === 0) {
            cancelledList.innerHTML = '<div class="empty-state">No cancelled orders in this range.</div>';
        }

        // Summary values
        const avg = completed.length > 0 ? totalSpent / completed.length : 0;
        const biggest = completed.length > 0 ? Math.max(...completed.map(o => o.price || 0)) : 0;

        totalSpentEl.innerText = `₹${Math.round(totalSpent).toLocaleString('en-IN')}`;
        totalOrdersEl.innerText = completed.length;
        avgOrderEl.innerText = `₹${Math.round(avg).toLocaleString('en-IN')}`;
        biggestOrderEl.innerText = `₹${biggest.toLocaleString('en-IN')}`;
        completedCount.innerText = completed.length;
        cancelledCount.innerText = cancelled.length;

        // Charts
        renderMonthlyChart(monthlyData);

        // Top 5 by price
        const top5 = [...completed].sort((a, b) => (b.price || 0) - (a.price || 0)).slice(0, 5);
        renderTopOrdersChart(top5);
    }

    // ── Destroy both charts ──
    function destroyCharts() {
        if (monthlyChart) { monthlyChart.destroy(); monthlyChart = null; }
        if (topOrdersChart) { topOrdersChart.destroy(); topOrdersChart = null; }
    }

    // ── Monthly Spending Bar Chart ──
    function renderMonthlyChart(monthlyData) {
        const canvas = document.getElementById('monthlyChart');
        const noData = document.getElementById('noMonthlyData');
        const ctx = canvas.getContext('2d');

        if (monthlyChart) { monthlyChart.destroy(); monthlyChart = null; }

        const keys = Object.keys(monthlyData);
        if (keys.length === 0) {
            canvas.style.display = 'none';
            noData.style.display = 'block';
            return;
        }
        canvas.style.display = '';
        noData.style.display = 'none';

        const labels = keys.sort((a, b) => {
            const da = new Date(`1 ${a}`), db = new Date(`1 ${b}`);
            return (isNaN(da) ? 0 : da) - (isNaN(db) ? 0 : db);
        });
        const data = labels.map(l => Math.round(monthlyData[l]));

        // Gradient plugin (runs after chart is sized)
        const gradPlugin = {
            id: 'barGradient',
            beforeDatasetsDraw(chart) {
                const { ctx: c, chartArea } = chart;
                if (!chartArea) return;
                const grad = c.createLinearGradient(0, chartArea.top, 0, chartArea.bottom);
                grad.addColorStop(0, 'rgba(40,116,240,0.95)');
                grad.addColorStop(1, 'rgba(40,116,240,0.30)');
                chart.data.datasets[0].backgroundColor = grad;
                chart.data.datasets[0].hoverBackgroundColor = 'rgba(40,116,240,1)';
            }
        };

        monthlyChart = new Chart(ctx, {
            type: 'bar',
            plugins: [gradPlugin],
            data: {
                labels,
                datasets: [{
                    label: 'Spent (₹)',
                    data,
                    backgroundColor: 'rgba(40,116,240,0.8)',
                    borderRadius: 6,
                    borderSkipped: false
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                animation: { duration: 500 },
                plugins: {
                    legend: { display: false },
                    tooltip: {
                        backgroundColor: '#1a1a2e',
                        titleColor: '#fff',
                        bodyColor: '#ccc',
                        padding: 12,
                        cornerRadius: 8,
                        callbacks: {
                            label: ctx => '  ₹' + ctx.parsed.y.toLocaleString('en-IN')
                        }
                    }
                },
                scales: {
                    x: { grid: { display: false }, ticks: { color: '#888', font: { size: 11 } } },
                    y: {
                        beginAtZero: true,
                        grid: { color: 'rgba(0,0,0,0.05)' },
                        ticks: {
                            color: '#888',
                            font: { size: 11 },
                            callback: v => v >= 1000 ? '₹' + (v / 1000).toFixed(0) + 'k' : '₹' + v
                        }
                    }
                }
            }
        });
    }

    // ── Top 5 Orders Horizontal Bar Chart ──
    function renderTopOrdersChart(top5) {
        const canvas = document.getElementById('topOrdersChart');
        const noData = document.getElementById('noTopData');
        const ctx = canvas.getContext('2d');

        if (topOrdersChart) { topOrdersChart.destroy(); topOrdersChart = null; }

        if (top5.length === 0) {
            canvas.style.display = 'none';
            noData.style.display = 'block';
            return;
        }
        canvas.style.display = '';
        noData.style.display = 'none';

        // Shorten label for readability
        const shorten = str => str && str.length > 22 ? str.slice(0, 22) + '…' : (str || 'Unknown');
        const labels = top5.map(o => shorten(o.title));
        const data = top5.map(o => o.price || 0);
        const colors = [
            'rgba(40,116,240,0.85)',
            'rgba(123,47,247,0.80)',
            'rgba(38,165,65,0.80)',
            'rgba(255,145,0,0.80)',
            'rgba(229,57,53,0.80)'
        ];

        topOrdersChart = new Chart(ctx, {
            type: 'bar',
            data: {
                labels,
                datasets: [{
                    label: 'Order Value (₹)',
                    data,
                    backgroundColor: colors,
                    borderRadius: 6,
                    borderSkipped: false
                }]
            },
            options: {
                indexAxis: 'y',   // horizontal bars
                responsive: true,
                maintainAspectRatio: false,
                animation: { duration: 500 },
                plugins: {
                    legend: { display: false },
                    tooltip: {
                        backgroundColor: '#1a1a2e',
                        titleColor: '#fff',
                        bodyColor: '#ccc',
                        padding: 12,
                        cornerRadius: 8,
                        callbacks: {
                            title: (items) => top5[items[0].dataIndex].title || 'Unknown',
                            label: ctx => '  ₹' + ctx.parsed.x.toLocaleString('en-IN')
                        }
                    }
                },
                scales: {
                    x: {
                        beginAtZero: true,
                        grid: { color: 'rgba(0,0,0,0.05)' },
                        ticks: {
                            color: '#888',
                            font: { size: 11 },
                            callback: v => v >= 1000 ? '₹' + (v / 1000).toFixed(0) + 'k' : '₹' + v
                        }
                    },
                    y: { grid: { display: false }, ticks: { color: '#555', font: { size: 12 } } }
                }
            }
        });
    }

    // ── Background sync complete ──
    chrome.runtime.onMessage.addListener((request) => {
        if (request.action === 'refresh_dashboard') {
            chrome.storage.local.get(['flipkartOrders'], (result) => {
                allOrders = result.flipkartOrders || [];

                // Save last-synced timestamp
                chrome.storage.local.set({ lastSynced: Date.now() });
                lastSyncedEl.innerText = `Last Synced: ${new Date().toLocaleString()}`;

                resyncBtn.innerText = '⟳ Resync Orders';
                resyncBtn.disabled = false;

                filterBtns.forEach(b => b.classList.remove('active'));
                document.querySelector('.filter-btn[data-range="all"]').classList.add('active');
                applyFilter('all');
            });
        }
    });
});
