// Service Worker for DisasterAlert India
// Provides offline functionality and caching

const CACHE_NAME = 'disaster-alert-india-v1';
const STATIC_CACHE_NAME = 'disaster-alert-static-v1';
const DYNAMIC_CACHE_NAME = 'disaster-alert-dynamic-v1';

const STATIC_FILES = [
    '/',
    '/index.html',
    '/css/styles.css',
    '/js/main.js',
    'https://cdn.tailwindcss.com',
    'https://cdn.jsdelivr.net/npm/@fortawesome/fontawesome-free@6.4.0/css/all.min.css',
    'https://fonts.googleapis.com/css2?family=Inter:wght@300;400;500;600;700&display=swap',
    'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css',
    'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js',
    'https://cdn.jsdelivr.net/npm/chart.js'
];

const CACHE_STRATEGIES = {
    CACHE_FIRST: 'cache-first',
    NETWORK_FIRST: 'network-first',
    CACHE_ONLY: 'cache-only',
    NETWORK_ONLY: 'network-only',
    STALE_WHILE_REVALIDATE: 'stale-while-revalidate'
};

// Install Event
self.addEventListener('install', event => {
    console.log('Service Worker: Installing...');
    event.waitUntil(
        caches.open(STATIC_CACHE_NAME)
            .then(cache => {
                console.log('Service Worker: Caching static files');
                return cache.addAll(STATIC_FILES);
            })
            .catch(error => {
                console.error('Service Worker: Error caching static files', error);
            })
    );
    self.skipWaiting();
});

// Activate Event
self.addEventListener('activate', event => {
    console.log('Service Worker: Activating...');
    event.waitUntil(
        caches.keys().then(cacheNames => {
            return Promise.all(
                cacheNames.map(cacheName => {
                    if (cacheName !== STATIC_CACHE_NAME && cacheName !== DYNAMIC_CACHE_NAME) {
                        console.log('Service Worker: Deleting old cache', cacheName);
                        return caches.delete(cacheName);
                    }
                })
            );
        })
    );
    self.clients.claim();
});

// Fetch Event
self.addEventListener('fetch', event => {
    const { request } = event;
    const url = new URL(request.url);

    // Handle different types of requests
    if (request.method === 'GET') {
        if (isStaticAsset(request)) {
            // Static assets: Cache First strategy
            event.respondWith(cacheFirst(request));
        } else if (isAPIRequest(request)) {
            // API requests: Network First strategy
            event.respondWith(networkFirst(request));
        } else if (isMapTileRequest(request)) {
            // Map tiles: Stale While Revalidate strategy
            event.respondWith(staleWhileRevalidate(request));
        } else {
            // Other requests: Network First with fallback
            event.respondWith(networkFirstWithFallback(request));
        }
    }
});

// Cache First Strategy
async function cacheFirst(request) {
    try {
        const cachedResponse = await caches.match(request);
        if (cachedResponse) {
            return cachedResponse;
        }

        const networkResponse = await fetch(request);
        if (networkResponse.ok) {
            const cache = await caches.open(STATIC_CACHE_NAME);
            cache.put(request, networkResponse.clone());
        }
        return networkResponse;
    } catch (error) {
        console.error('Cache First strategy failed:', error);
        return new Response('Offline content not available', { status: 503 });
    }
}

// Network First Strategy
async function networkFirst(request) {
    try {
        const networkResponse = await fetch(request);
        if (networkResponse.ok) {
            const cache = await caches.open(DYNAMIC_CACHE_NAME);
            cache.put(request, networkResponse.clone());
        }
        return networkResponse;
    } catch (error) {
        console.log('Network failed, trying cache:', error);
        const cachedResponse = await caches.match(request);
        if (cachedResponse) {
            return cachedResponse;
        }
        
        // Return offline fallback for API requests
        if (isAPIRequest(request)) {
            return new Response(JSON.stringify({
                error: 'Network unavailable',
                offline: true,
                message: 'This content is not available offline'
            }), {
                headers: { 'Content-Type': 'application/json' },
                status: 503
            });
        }
        
        return new Response('Content not available offline', { status: 503 });
    }
}

// Network First with Fallback
async function networkFirstWithFallback(request) {
    try {
        return await networkFirst(request);
    } catch (error) {
        // Return offline page for navigation requests
        if (request.mode === 'navigate') {
            const offlineResponse = await caches.match('/index.html');
            if (offlineResponse) {
                return offlineResponse;
            }
        }
        return new Response('Page not available offline', { status: 503 });
    }
}

// Stale While Revalidate Strategy
async function staleWhileRevalidate(request) {
    const cachedResponse = await caches.match(request);
    
    // Immediately return cached version if available
    const fetchPromise = fetch(request).then(networkResponse => {
        if (networkResponse.ok) {
            const cache = caches.open(DYNAMIC_CACHE_NAME);
            cache.then(c => c.put(request, networkResponse.clone()));
        }
        return networkResponse;
    }).catch(error => {
        console.log('Network failed for stale-while-revalidate:', error);
        return cachedResponse;
    });

    return cachedResponse || fetchPromise;
}

// Helper Functions
function isStaticAsset(request) {
    const url = new URL(request.url);
    return url.pathname.includes('/css/') || 
           url.pathname.includes('/js/') || 
           url.pathname.includes('/images/') ||
           url.pathname.endsWith('.css') ||
           url.pathname.endsWith('.js') ||
           url.pathname.endsWith('.png') ||
           url.pathname.endsWith('.jpg') ||
           url.pathname.endsWith('.ico');
}

function isAPIRequest(request) {
    const url = new URL(request.url);
    return url.pathname.includes('/api/') ||
           url.pathname.includes('/tables/') ||
           url.hostname.includes('api.');
}

function isMapTileRequest(request) {
    const url = new URL(request.url);
    return url.hostname.includes('tile.openstreetmap.org') ||
           url.hostname.includes('arcgisonline.com') ||
           url.pathname.includes('/tile/');
}

// Background Sync for offline form submissions
self.addEventListener('sync', event => {
    if (event.tag === 'background-sync-report') {
        console.log('Service Worker: Background sync for reports');
        event.waitUntil(syncReports());
    }
});

async function syncReports() {
    try {
        // Get pending reports from IndexedDB
        const pendingReports = await getPendingReports();
        
        for (const report of pendingReports) {
            try {
                const response = await fetch('/tables/user_reports', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(report.data)
                });
                
                if (response.ok) {
                    await removePendingReport(report.id);
                    console.log('Report synced successfully:', report.id);
                }
            } catch (error) {
                console.error('Failed to sync report:', report.id, error);
            }
        }
    } catch (error) {
        console.error('Background sync failed:', error);
    }
}

// Push Notifications for emergency alerts
self.addEventListener('push', event => {
    console.log('Service Worker: Push notification received');
    
    let notificationData = {};
    
    if (event.data) {
        try {
            notificationData = event.data.json();
        } catch (error) {
            notificationData = {
                title: 'Disaster Alert',
                body: event.data.text() || 'New emergency alert available',
                icon: '/images/icon-192.png',
                badge: '/images/badge-72.png'
            };
        }
    }

    const notificationOptions = {
        body: notificationData.body || 'New disaster alert in your area',
        icon: notificationData.icon || '/images/icon-192.png',
        badge: notificationData.badge || '/images/badge-72.png',
        vibrate: [200, 100, 200, 100, 200, 100, 200],
        tag: 'disaster-alert',
        renotify: true,
        requireInteraction: true,
        actions: [
            {
                action: 'view',
                title: 'View Details',
                icon: '/images/view-icon.png'
            },
            {
                action: 'close',
                title: 'Dismiss',
                icon: '/images/close-icon.png'
            }
        ],
        data: {
            url: notificationData.url || '/',
            timestamp: Date.now()
        }
    };

    event.waitUntil(
        self.registration.showNotification(
            notificationData.title || 'Emergency Alert',
            notificationOptions
        )
    );
});

// Handle notification clicks
self.addEventListener('notificationclick', event => {
    console.log('Service Worker: Notification click received');
    
    event.notification.close();
    
    if (event.action === 'view') {
        event.waitUntil(
            clients.openWindow(event.notification.data.url || '/')
        );
    } else if (event.action === 'close') {
        // Just close the notification
        return;
    } else {
        // Default action - open the app
        event.waitUntil(
            clients.openWindow('/')
        );
    }
});

// IndexedDB helpers for offline functionality
async function getPendingReports() {
    // Implementation would use IndexedDB to store offline reports
    // For now, return empty array
    return [];
}

async function removePendingReport(id) {
    // Implementation would remove report from IndexedDB
    console.log('Removing pending report:', id);
}

// Cache size management
async function cleanupOldCaches() {
    const cacheNames = await caches.keys();
    const oldCaches = cacheNames.filter(name => 
        name !== STATIC_CACHE_NAME && name !== DYNAMIC_CACHE_NAME
    );
    
    return Promise.all(
        oldCaches.map(name => caches.delete(name))
    );
}

// Periodic cache cleanup
self.addEventListener('message', event => {
    if (event.data && event.data.type === 'CLEANUP_CACHES') {
        event.waitUntil(cleanupOldCaches());
    }
});

console.log('Service Worker: Script loaded');