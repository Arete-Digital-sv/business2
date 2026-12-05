// Lógica Principal - La Abuela Cocina Urbana

const firebaseConfig = {
    apiKey: "AIzaSyCbi_zXZbec6_mPbVe7g8sezq6a3rdHO5I",
    authDomain: "la-abuela-cocina-urbana.firebaseapp.com",
    projectId: "la-abuela-cocina-urbana",
    storageBucket: "la-abuela-cocina-urbana.firebasestorage.app",
    messagingSenderId: "156695415462",
    appId: "1:156695415462:web:b6e4c19eb9cd8485678267"
};

if (!firebase.apps.length) firebase.initializeApp(firebaseConfig);
const db = firebase.firestore();

// Estado global
let productsMap = {};
let cart = JSON.parse(localStorage.getItem('cart_la_abuela')) || [];
let extrasList = [
    { id: 'ext_guacamole', nombre: 'Guacamole', precio: 1.00, activo: true },
    { id: 'ext_carne', nombre: 'Carne extra', precio: 2.00, activo: true },
    { id: 'ext_queso', nombre: 'Extra queso', precio: 0.75, activo: true },
    { id: 'ext_jalapeno', nombre: 'Extra jalapeño', precio: 0.50, activo: true }
];

let deliveryConfig = {
    restaurantLat: 13.714188,
    restaurantLng: -89.107313,
    maxRadiusKm: 12,
    zonas: [
        { nombre: "San Bartolo", precio: 2.00, activa: true },
        { nombre: "Centro Urbano", precio: 2.50, activa: true },
        { nombre: "Ilopango", precio: 2.50, activa: true },
        { nombre: "Parte de San Martín", precio: 3.00, activa: true },
        { nombre: "Las Cimas #1", precio: 2.50, activa: true },
        { nombre: "Las Cimas #2", precio: 2.50, activa: true },
        { nombre: "Las Cimas #3", precio: 2.50, activa: true },
        { nombre: "Cumbres", precio: 3.00, activa: true },
        { nombre: "Altavista", precio: 3.00, activa: true },
        { nombre: "Soyapango", precio: 3.00, activa: true }
    ]
};

// Zona detectada automáticamente desde la dirección escrita
let detectedZoneByAddress = null;

// Estado del modal de personalización
let currentModalProductId = null;
let currentModalQty = 1;
let currentModalVariant = "";
let currentModalExtras = {}; // { extraId: cantidad }

// Referencias DOM
const cartSidebar = document.getElementById('cart-sidebar');
const cartOverlay = document.getElementById('cart-overlay');
const cartItemsContainer = document.getElementById('cart-items');
const cartCountElement = document.getElementById('cart-count');
const cartTotalElement = document.getElementById('cart-total');
const btnWhatsApp = document.getElementById('btn-whatsapp');
const btnEmpty = document.getElementById('btn-empty');

// Inicialización inmediata al cargar el DOM
document.addEventListener('DOMContentLoaded', () => {
    loadDynamicMenu();
    renderDeliveryZonesSelect();
    loadSavedCustomer();
    loadDeliveryConfig();
    loadExtrasConfig();
    saveAndRenderCart();
});

// ==========================================
// CARGA DE CONFIGURACIONES DESDE FIRESTORE
// ==========================================

async function loadDeliveryConfig() {
    try {
        const doc = await db.collection("configuracion").doc("delivery").get();
        if (doc.exists) {
            const data = doc.data();
            deliveryConfig = {
                restaurantLat: parseFloat(data.restaurantLat) || 13.714188,
                restaurantLng: parseFloat(data.restaurantLng) || -89.107313,
                maxRadiusKm: parseFloat(data.maxRadiusKm) || 12,
                zonas: Array.isArray(data.zonas) && data.zonas.length > 0 ? data.zonas : deliveryConfig.zonas
            };
        }
    } catch (e) {
        console.warn("Usando zonas de delivery por defecto:", e);
    }
    renderDeliveryZonesSelect();

    // Reaplicar zona guardada o detectada después de cargar las zonas reales de Firestore
    const saved = JSON.parse(localStorage.getItem('cliente_la_abuela') || 'null');
    const zoneSel = document.getElementById('delivery-zone');
    if (saved && saved.zona && zoneSel && !zoneSel.value) {
        zoneSel.value = saved.zona;
    }
    detectAndApplyZoneFromAddress(false);
    saveAndRenderCart();
}

function renderDeliveryZonesSelect() {
    const select = document.getElementById('delivery-zone');
    if (!select) return;
    const previousValue = select.value;
    select.innerHTML = '<option value="">Seleccione su zona...</option>';

    deliveryConfig.zonas
        .filter(z => z.activa !== false)
        .forEach(z => {
            const opt = document.createElement('option');
            opt.value = z.nombre;
            opt.dataset.price = parseFloat(z.precio).toFixed(2);
            opt.textContent = `${z.nombre} (+$${parseFloat(z.precio).toFixed(2)})`;
            select.appendChild(opt);
        });

    if (previousValue) select.value = previousValue;
}

async function loadExtrasConfig() {
    try {
        const doc = await db.collection("configuracion").doc("extras").get();
        if (doc.exists && Array.isArray(doc.data().items)) {
            extrasList = doc.data().items.filter(e => e.activo !== false);
        }
    } catch (e) {
        console.warn("Usando extras por defecto:", e);
    }
}

// ==========================================
// DETECCIÓN AUTOMÁTICA Y BLOQUEO DE ZONA POR DIRECCIÓN
// ==========================================

const ZONE_ALIASES_MAP = {
    "cumbres": ["cumbres de san bartolo", "cumbres de ilopango", "cumbres"],
    "altavista": ["urbanizacion altavista", "urb altavista", "residencial altavista", "res altavista", "altavista", "alta vista"],
    "san bartolo": ["san bartolo"],
    "centro urbano": ["centro urbano"],
    "las cimas #1": ["las cimas 1", "cimas 1", "las cimas i", "cimas i", "cima 1"],
    "las cimas #2": ["las cimas 2", "cimas 2", "las cimas ii", "cimas ii", "cima 2"],
    "las cimas #3": ["las cimas 3", "cimas 3", "las cimas iii", "cimas iii", "cima 3"],
    "las cimas 1": ["las cimas 1", "cimas 1", "las cimas i", "cimas i", "cima 1"],
    "las cimas 2": ["las cimas 2", "cimas 2", "las cimas ii", "cimas ii", "cima 2"],
    "las cimas 3": ["las cimas 3", "cimas 3", "las cimas iii", "cimas iii", "cima 3"],
    "parte de san martin": ["parte de san martin", "san martin"],
    "ilopango": ["ilopango"],
    "soyapango": ["soyapango"]
};

const BROAD_MUNICIPALITIES = new Set([
    "ilopango",
    "soyapango",
    "san martin",
    "parte de san martin"
]);

function normalizeTextForMatch(text) {
    return (text || '')
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/[#.,\-_/()]/g, " ")
        .replace(/\s+/g, " ")
        .trim();
}

function escapeRegex(str) {
    return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function getZoneMatchKeywords(zoneName) {
    const normName = normalizeTextForMatch(zoneName);
    const aliases = new Set();

    if (ZONE_ALIASES_MAP[normName]) {
        ZONE_ALIASES_MAP[normName].forEach(k => aliases.add(k));
    }

    aliases.add(normName);

    const coreName = normName
        .replace(/^(parte de|sector|colonia|col|residencial|res|urbanizacion|urb|reparto|barrio|canton)\s+/i, '')
        .trim();
    if (coreName && coreName.length >= 3) {
        aliases.add(coreName);
    }

    return Array.from(aliases).filter(k => k.length >= 3);
}

function detectZoneFromAddress(addressText) {
    const normalizedAddr = normalizeTextForMatch(addressText);
    if (!normalizedAddr) return null;

    const activeZones = deliveryConfig.zonas.filter(z => z.activa !== false);
    const matches = [];

    activeZones.forEach(zone => {
        const normZone = normalizeTextForMatch(zone.nombre);
        const isBroad = BROAD_MUNICIPALITIES.has(normZone);
        const priority = isBroad ? 1 : 2; // Colonias/urbanizaciones específicas ganan sobre municipio general
        const keywords = getZoneMatchKeywords(zone.nombre);

        keywords.forEach(kw => {
            const regex = new RegExp(`(?:^|\\s)${escapeRegex(kw)}(?:$|\\s)`);
            if (regex.test(normalizedAddr)) {
                matches.push({
                    zoneName: zone.nombre,
                    price: parseFloat(zone.precio) || 0,
                    priority,
                    keywordLength: kw.length
                });
            }
        });
    });

    if (matches.length === 0) return null;

    // Ordenar: 1) Mayor prioridad (específica > municipio), 2) Palabra clave más larga/específica, 3) Mayor tarifa en empate
    matches.sort((a, b) => {
        if (b.priority !== a.priority) return b.priority - a.priority;
        if (b.keywordLength !== a.keywordLength) return b.keywordLength - a.keywordLength;
        return b.price - a.price;
    });

    return matches[0].zoneName;
}

function updateZoneMatchStatusUI(type, message) {
    const statusEl = document.getElementById('zone-match-status');
    if (!statusEl) return;

    if (!message) {
        statusEl.style.display = 'none';
        statusEl.textContent = '';
        return;
    }

    statusEl.style.display = 'block';
    if (type === 'locked') {
        statusEl.style.color = '#25D366';
    } else if (type === 'warning') {
        statusEl.style.color = '#ff8a80';
    } else {
        statusEl.style.color = 'var(--text-muted)';
    }
    statusEl.textContent = message;
}

function detectAndApplyZoneFromAddress(notifyCorrection = false) {
    const addrInput = document.getElementById('client-address');
    const zoneSelect = document.getElementById('delivery-zone');
    const methodSelect = document.getElementById('delivery-method');
    if (!addrInput || !zoneSelect) return null;

    const addressText = addrInput.value.trim();
    const matchedZone = detectZoneFromAddress(addressText);
    detectedZoneByAddress = matchedZone;

    if (matchedZone) {
        const previousZone = zoneSelect.value;
        const selectedOpt = Array.from(zoneSelect.options).find(o => o.value === matchedZone);

        if (selectedOpt) {
            zoneSelect.value = matchedZone;
            const priceTxt = selectedOpt.dataset.price ? `$${selectedOpt.dataset.price}` : '';

            if (previousZone && previousZone !== matchedZone && notifyCorrection) {
                updateZoneMatchStatusUI('locked', `🔒 Zona ajustada automáticamente a "${matchedZone}" (${priceTxt}) según tu dirección.`);
                showToast(`📍 Zona actualizada a ${matchedZone} (${priceTxt}) según tu dirección.`, false);
            } else {
                updateZoneMatchStatusUI('locked', `🔒 Zona detectada por tu dirección: ${matchedZone} (${priceTxt}).`);
            }
        }
    } else {
        if (methodSelect && methodSelect.value === 'delivery' && addressText.length >= 5) {
            updateZoneMatchStatusUI('info', 'ℹ️ No identificamos la zona en tu dirección. Inclúyela en el texto o selecciónala en la lista.');
        } else {
            updateZoneMatchStatusUI('none', '');
        }
    }

    return matchedZone;
}

function handleAddressInput() {
    detectAndApplyZoneFromAddress(true);
    saveAndRenderCart();
}

function handleManualZoneChange() {
    const zoneSelect = document.getElementById('delivery-zone');
    const addrInput = document.getElementById('client-address');
    if (!zoneSelect) return;

    const currentAddress = addrInput ? addrInput.value.trim() : '';
    const verifiedZone = detectZoneFromAddress(currentAddress);
    detectedZoneByAddress = verifiedZone;

    if (verifiedZone && zoneSelect.value !== verifiedZone) {
        const attemptedZone = zoneSelect.value || 'otra zona';
        zoneSelect.value = verifiedZone;

        const selectedOpt = zoneSelect.options[zoneSelect.selectedIndex];
        const priceTxt = selectedOpt && selectedOpt.dataset.price ? `$${selectedOpt.dataset.price}` : '';

        updateZoneMatchStatusUI(
            'warning',
            `⚠️ No puedes cambiar a "${attemptedZone}" porque no coincide con tu dirección. Zona fijada: ${verifiedZone} (${priceTxt}).`
        );
        alert(`La zona "${attemptedZone}" no coincide con la dirección ingresada.\n\nSegún tu dirección, tu zona correspondiente es "${verifiedZone}". Si tu dirección es otra, corrígela arriba primero.`);
    } else if (verifiedZone) {
        const selectedOpt = zoneSelect.options[zoneSelect.selectedIndex];
        const priceTxt = selectedOpt && selectedOpt.dataset.price ? `$${selectedOpt.dataset.price}` : '';
        updateZoneMatchStatusUI('locked', `🔒 Zona detectada por tu dirección: ${verifiedZone} (${priceTxt}).`);
    }

    saveAndRenderCart();
}

// ==========================================
// MENÚ DINÁMICO
// ==========================================

function loadDynamicMenu() {
    db.collection("productos").orderBy("orden").get().then((querySnapshot) => {
        const categories = ['tab-platillos', 'tab-burgers', 'tab-tacos', 'tab-tortas', 'tab-bebidas'];
        categories.forEach(cat => {
            const grid = document.querySelector(`#${cat} .menu-grid`);
            if (grid) grid.innerHTML = '';
        });
        productsMap = {};

        querySnapshot.forEach((doc) => {
            const plato = doc.data();
            const id = doc.id;
            if (plato.pausado === true) return;

            productsMap[id] = { id, ...plato };

            const hasOptions = Array.isArray(plato.opciones) && plato.opciones.length > 0;
            const optionsPreview = hasOptions
                ? `<div class="product-options-tag">Opciones: ${plato.opciones.join(' · ')}</div>`
                : '';

            const htmlContent = `
                <div class="product-card">
                    <img src="${plato.imagen || 'img/logo.png'}" alt="${plato.nombre}" class="product-img" loading="lazy" onerror="this.src='img/logo.png'">
                    <div class="product-info">
                        <div class="card-header">
                            <span class="product-title">${plato.nombre}</span>
                            <span class="product-price">$${Number(plato.precio).toFixed(2)}</span>
                        </div>
                        ${optionsPreview}
                        <p class="product-desc">${plato.descripcion || ''}</p>
                        <button class="btn-add" onclick="openProductModal('${id}')">+ Agregar al carrito</button>
                    </div>
                </div>
            `;

            const gridTarget = document.querySelector(`#${plato.categoria} .menu-grid`);
            if (gridTarget) gridTarget.innerHTML += htmlContent;
        });
    }).catch((error) => {
        console.error("Error al cargar el menú desde Firebase: ", error);
        const firstGrid = document.querySelector('#tab-platillos .menu-grid');
        if (firstGrid) {
            firstGrid.innerHTML = '<p class="menu-loading-msg">No se pudo cargar el menú. Por favor recarga la página.</p>';
        }
    });
}

function openTab(evt, tabName) {
    const tabcontent = document.getElementsByClassName("menu-tab");
    for (let i = 0; i < tabcontent.length; i++) tabcontent[i].classList.remove("active");
    const tablinks = document.getElementsByClassName("tab-btn");
    for (let i = 0; i < tablinks.length; i++) tablinks[i].classList.remove("active");

    document.getElementById(tabName).classList.add("active");
    evt.currentTarget.classList.add("active");
}

// ==========================================
// MODAL DE PERSONALIZACIÓN POR ÍTEM
// ==========================================

function openProductModal(productId) {
    const plato = productsMap[productId];
    if (!plato) return;

    currentModalProductId = productId;
    currentModalQty = 1;
    currentModalVariant = "";
    currentModalExtras = {};

    document.getElementById('modal-product-img').src = plato.imagen || 'img/logo.png';
    document.getElementById('modal-product-name').textContent = plato.nombre;
    document.getElementById('modal-product-desc').textContent = plato.descripcion || '';
    document.getElementById('modal-product-base-price').textContent = `$${Number(plato.precio).toFixed(2)}`;
    document.getElementById('modal-item-note').value = '';
    document.getElementById('modal-qty').textContent = '1';

    // Proteínas / Opciones
    const variantsContainer = document.getElementById('modal-variants-container');
    const variantsList = document.getElementById('modal-variants-list');
    variantsList.innerHTML = '';

    const opciones = Array.isArray(plato.opciones) ? plato.opciones.filter(Boolean) : [];
    if (opciones.length > 0) {
        variantsContainer.style.display = 'block';
        opciones.forEach((op, idx) => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'variant-pill';
            btn.textContent = op;
            btn.onclick = () => selectVariant(op, btn);
            variantsList.appendChild(btn);
            if (idx === 0 && opciones.length === 1) {
                selectVariant(op, btn);
            }
        });
    } else {
        variantsContainer.style.display = 'none';
    }

    // Extras (+)
    const extrasContainer = document.getElementById('modal-extras-container');
    const extrasListEl = document.getElementById('modal-extras-list');
    extrasListEl.innerHTML = '';

    const allowExtras = plato.permiteExtras !== false && plato.categoria !== 'tab-bebidas';
    if (allowExtras && extrasList.length > 0) {
        extrasContainer.style.display = 'block';
        extrasList.forEach(extra => {
            const row = document.createElement('div');
            row.className = 'extra-row';
            row.innerHTML = `
                <div>
                    <span class="extra-name">${extra.nombre}</span>
                    <span class="extra-price">+$${Number(extra.precio).toFixed(2)}</span>
                </div>
                <div class="qty-controls">
                    <button type="button" class="qty-btn" onclick="changeExtraQty('${extra.id}', -1)">−</button>
                    <span id="extra-qty-${extra.id}" style="min-width:18px; text-align:center; font-weight:600;">0</span>
                    <button type="button" class="qty-btn" onclick="changeExtraQty('${extra.id}', 1)">+</button>
                </div>
            `;
            extrasListEl.appendChild(row);
        });
    } else {
        extrasContainer.style.display = 'none';
    }

    updateModalTotal();
    document.getElementById('product-modal-overlay').classList.add('active');
    document.getElementById('product-modal').style.display = 'flex';
}

function closeProductModal() {
    document.getElementById('product-modal-overlay').classList.remove('active');
    document.getElementById('product-modal').style.display = 'none';
}

function selectVariant(op, btnElement) {
    currentModalVariant = op;
    document.querySelectorAll('.variant-pill').forEach(b => b.classList.remove('active'));
    btnElement.classList.add('active');
}

function changeExtraQty(extraId, delta) {
    const current = currentModalExtras[extraId] || 0;
    const next = Math.max(0, current + delta);
    if (next === 0) delete currentModalExtras[extraId];
    else currentModalExtras[extraId] = next;

    const span = document.getElementById(`extra-qty-${extraId}`);
    if (span) span.textContent = next;
    updateModalTotal();
}

function changeModalQty(delta) {
    currentModalQty = Math.max(1, currentModalQty + delta);
    document.getElementById('modal-qty').textContent = currentModalQty;
    updateModalTotal();
}

function updateModalTotal() {
    const plato = productsMap[currentModalProductId];
    if (!plato) return;
    let unitPrice = Number(plato.precio);

    Object.entries(currentModalExtras).forEach(([extId, qty]) => {
        const ext = extrasList.find(e => e.id === extId);
        if (ext) unitPrice += Number(ext.precio) * qty;
    });

    const total = unitPrice * currentModalQty;
    document.getElementById('btn-confirm-add').textContent = `Agregar al carrito · $${total.toFixed(2)}`;
}

function confirmAddToCart() {
    const plato = productsMap[currentModalProductId];
    if (!plato) return;

    const opciones = Array.isArray(plato.opciones) ? plato.opciones.filter(Boolean) : [];
    if (opciones.length > 0 && !currentModalVariant) {
        alert("Por favor elige una proteína / opción para este platillo.");
        return;
    }

    const chosenExtras = [];
    let extrasSum = 0;
    Object.entries(currentModalExtras).forEach(([extId, qty]) => {
        const ext = extrasList.find(e => e.id === extId);
        if (ext && qty > 0) {
            chosenExtras.push({ id: ext.id, nombre: ext.nombre, precio: Number(ext.precio), qty });
            extrasSum += Number(ext.precio) * qty;
        }
    });

    const note = document.getElementById('modal-item-note').value.trim();
    const unitPrice = Number(plato.precio) + extrasSum;

    const extrasKey = chosenExtras.map(e => `${e.id}:${e.qty}`).sort().join(',');
    const cartKey = `${plato.id}|${currentModalVariant}|${extrasKey}|${note}`;

    const existing = cart.find(i => i.cartKey === cartKey);
    if (existing) {
        existing.quantity += currentModalQty;
    } else {
        cart.push({
            cartKey,
            id: plato.id,
            name: plato.nombre,
            basePrice: Number(plato.precio),
            price: unitPrice,
            variant: currentModalVariant,
            extras: chosenExtras,
            note,
            quantity: currentModalQty
        });
    }

    saveAndRenderCart();
    closeProductModal();
    showToast(`✅ ${plato.nombre} agregado al carrito`);
}

function showToast(message, showAction = true) {
    const toast = document.getElementById('toast-notification');
    if (!toast) return;
    toast.innerHTML = showAction
        ? `${message} <button type="button" onclick="toggleCart()" class="toast-btn">Ver pedido</button>`
        : message;
    toast.classList.add('show');
    clearTimeout(window.toastTimeout);
    window.toastTimeout = setTimeout(() => {
        toast.classList.remove('show');
    }, 3500);
}

// ==========================================
// CARRITO Y DATOS DEL CLIENTE
// ==========================================

function toggleCart() {
    cartSidebar.classList.toggle('active');
    cartOverlay.classList.toggle('active');
}

function toggleDeliveryZones() {
    const method = document.getElementById('delivery-method').value;
    const deliveryContainer = document.getElementById('delivery-fields-container');
    const mesaContainer = document.getElementById('mesa-field-container');
    const deliveryZone = document.getElementById('delivery-zone');

    if (method === 'delivery') {
        deliveryContainer.style.display = 'block';
        mesaContainer.style.display = 'none';
        detectAndApplyZoneFromAddress(false);
    } else if (method === 'mesa') {
        deliveryContainer.style.display = 'none';
        mesaContainer.style.display = 'block';
        if (deliveryZone) deliveryZone.value = '';
        detectedZoneByAddress = null;
        updateZoneMatchStatusUI('none', '');
    } else {
        deliveryContainer.style.display = 'none';
        mesaContainer.style.display = 'none';
        if (deliveryZone) deliveryZone.value = '';
        detectedZoneByAddress = null;
        updateZoneMatchStatusUI('none', '');
    }
    saveAndRenderCart();
}

function updateQuantity(cartKey, change) {
    const idx = cart.findIndex(i => (i.cartKey || i.id) === cartKey);
    if (idx > -1) {
        cart[idx].quantity += change;
        if (cart[idx].quantity <= 0) cart.splice(idx, 1);
    }
    saveAndRenderCart();
}

function removeItemFromCart(cartKey) {
    cart = cart.filter(i => (i.cartKey || i.id) !== cartKey);
    saveAndRenderCart();
}

function emptyCart() {
    if (confirm("¿Estás seguro de que deseas vaciar tu carrito?")) {
        cart = [];
        saveAndRenderCart();
    }
}

function getSelectedDeliveryCost() {
    const deliveryMethod = document.getElementById('delivery-method');
    const deliveryZone = document.getElementById('delivery-zone');
    if (!deliveryMethod || deliveryMethod.value !== 'delivery' || !deliveryZone || !deliveryZone.value) {
        return 0;
    }
    const selectedOpt = deliveryZone.options[deliveryZone.selectedIndex];
    return selectedOpt && selectedOpt.dataset.price ? parseFloat(selectedOpt.dataset.price) : 0;
}

function saveAndRenderCart() {
    localStorage.setItem('cart_la_abuela', JSON.stringify(cart));
    cartItemsContainer.innerHTML = '';
    let total = 0, totalItems = 0;

    const floatingBar = document.getElementById('floating-cart-bar');
    const floatingSummary = document.getElementById('floating-cart-summary');

    if (cart.length === 0) {
        cartItemsContainer.innerHTML = `
            <div style="text-align:center; padding: 30px 10px; color:var(--text-muted);">
                <div style="font-size:2.5rem; margin-bottom:10px;">🛒</div>
                <p>Tu carrito está vacío</p>
            </div>`;
        btnWhatsApp.disabled = true;
        btnWhatsApp.style.opacity = '0.5';
        btnEmpty.style.display = 'none';
        cartTotalElement.innerText = `$0.00`;
        if (floatingBar) floatingBar.style.display = 'none';
    } else {
        btnWhatsApp.disabled = false;
        btnWhatsApp.style.opacity = '1';
        btnEmpty.style.display = 'block';

        cart.forEach(item => {
            const key = item.cartKey || item.id;
            const subtotal = item.price * item.quantity;
            total += subtotal;
            totalItems += item.quantity;

            const variantText = item.variant ? `<div class="cart-item-meta">Opción: <strong>${item.variant}</strong></div>` : '';
            const extrasText = (item.extras && item.extras.length > 0)
                ? `<div class="cart-item-meta">Extras: ${item.extras.map(e => `+${e.qty} ${e.nombre}`).join(', ')}</div>`
                : '';
            const noteText = item.note ? `<div class="cart-item-note">Nota: "${item.note}"</div>` : '';

            cartItemsContainer.innerHTML += `
                <div class="cart-item">
                    <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:8px;">
                        <div class="cart-item-title">${item.name}</div>
                        <button class="btn-remove-item" onclick="removeItemFromCart('${key.replace(/'/g, "\\'")}')" title="Eliminar ítem">🗑️</button>
                    </div>
                    ${variantText}
                    ${extrasText}
                    ${noteText}
                    <div class="cart-item-controls">
                        <div class="qty-controls">
                            <button class="qty-btn" onclick="updateQuantity('${key.replace(/'/g, "\\'")}', -1)">−</button>
                            <span style="width:20px;text-align:center;font-weight:bold;">${item.quantity}</span>
                            <button class="qty-btn" onclick="updateQuantity('${key.replace(/'/g, "\\'")}', 1)">+</button>
                        </div>
                        <div class="item-price">$${subtotal.toFixed(2)}</div>
                    </div>
                </div>`;
        });

        const deliveryCost = getSelectedDeliveryCost();
        const finalTotal = total + deliveryCost;

        if (deliveryCost > 0) {
            cartTotalElement.innerHTML = `
                <div style="display: flex; flex-direction: column; text-align: right;">
                    <span style="font-size: 0.9rem; color: var(--text-muted); font-weight: normal;">Subtotal: $${total.toFixed(2)}</span>
                    <span style="font-size: 0.9rem; color: var(--text-muted); font-weight: normal; margin-bottom: 5px;">Envío (${document.getElementById('delivery-zone').value}): $${deliveryCost.toFixed(2)}</span>
                    <span>$${finalTotal.toFixed(2)}</span>
                </div>
            `;
        } else {
            cartTotalElement.innerText = `$${finalTotal.toFixed(2)}`;
        }

        if (floatingBar && floatingSummary) {
            floatingBar.style.display = 'flex';
            floatingSummary.textContent = `🛒 ${totalItems} ${totalItems === 1 ? 'producto' : 'productos'} · $${finalTotal.toFixed(2)}`;
        }
    }

    cartCountElement.innerText = totalItems;
}

// ==========================================
// REGISTRO Y PERSISTENCIA DEL CLIENTE
// ==========================================

function normalizePhone(phone) {
    return (phone || '').replace(/\D/g, '');
}

function loadSavedCustomer() {
    const saved = JSON.parse(localStorage.getItem('cliente_la_abuela') || 'null');
    if (!saved) return;

    if (saved.nombre) document.getElementById('client-name').value = saved.nombre;
    if (saved.telefono) document.getElementById('client-phone').value = saved.telefono;
    if (saved.direccion) document.getElementById('client-address').value = saved.direccion;
    if (saved.puntoReferencia) document.getElementById('client-reference').value = saved.puntoReferencia;
    if (saved.zona) {
        const zoneSel = document.getElementById('delivery-zone');
        if (zoneSel) zoneSel.value = saved.zona;
    }
    if (saved.mapCoords) {
        document.getElementById('map-coordinates').value = saved.mapCoords;
        const indicator = document.getElementById('map-saved-indicator');
        if (indicator) {
            indicator.textContent = "📍 Ubicación en mapa guardada";
            indicator.style.display = "block";
        }
    }

    const banner = document.getElementById('saved-client-banner');
    if (banner && saved.nombre) banner.style.display = 'flex';

    detectAndApplyZoneFromAddress(false);
}

function saveCustomerData(customerObj) {
    localStorage.setItem('cliente_la_abuela', JSON.stringify(customerObj));
    const cleanPhone = normalizePhone(customerObj.telefono);
    if (cleanPhone.length >= 8) {
        db.collection("clientes").doc(cleanPhone).set({
            ...customerObj,
            actualizado: firebase.firestore.FieldValue.serverTimestamp()
        }, { merge: true }).catch(err => console.warn("No se pudo respaldar cliente:", err));
    }
}

function clearSavedCustomer() {
    localStorage.removeItem('cliente_la_abuela');
    document.getElementById('client-name').value = '';
    document.getElementById('client-phone').value = '';
    document.getElementById('client-address').value = '';
    document.getElementById('client-reference').value = '';
    document.getElementById('delivery-zone').value = '';
    document.getElementById('map-coordinates').value = '';
    detectedZoneByAddress = null;
    updateZoneMatchStatusUI('none', '');
    const indicator = document.getElementById('map-saved-indicator');
    if (indicator) indicator.style.display = 'none';
    const banner = document.getElementById('saved-client-banner');
    if (banner) banner.style.display = 'none';
    saveAndRenderCart();
}

async function lookupCustomerByPhone() {
    let phoneInput = document.getElementById('client-phone').value.trim();
    if (!phoneInput) {
        phoneInput = prompt("Ingresa tu número de teléfono para buscar tus datos guardados:") || '';
    }
    const cleanPhone = normalizePhone(phoneInput);
    if (cleanPhone.length < 8) {
        alert("Ingresa un número de teléfono válido (mínimo 8 dígitos).");
        return;
    }

    try {
        const doc = await db.collection("clientes").doc(cleanPhone).get();
        if (doc.exists) {
            const data = doc.data();
            localStorage.setItem('cliente_la_abuela', JSON.stringify(data));
            loadSavedCustomer();
            saveAndRenderCart();
            alert(`¡Bienvenido de vuelta, ${data.nombre || ''}! Tus datos han sido cargados.`);
        } else {
            alert("No encontramos un pedido previo con ese número. Completa tus datos esta vez y quedarán guardados para la próxima.");
        }
    } catch (e) {
        console.error(e);
        alert("No se pudieron consultar los datos en este momento.");
    }
}

// ==========================================
// ENVÍO POR WHATSAPP Y REGISTRO
// ==========================================

async function sendWhatsApp() {
    const clientName = document.getElementById('client-name').value.trim();
    const clientPhone = document.getElementById('client-phone').value.trim();
    const deliveryMethod = document.getElementById('delivery-method').value;
    const zoneSelect = document.getElementById('delivery-zone');
    let deliveryZone = zoneSelect ? zoneSelect.value : '';
    const clientAddress = document.getElementById('client-address').value.trim();
    const clientReference = document.getElementById('client-reference').value.trim();
    const tableNumber = document.getElementById('table-number').value.trim();
    const locationDetails = document.getElementById('location-details').value.trim();
    const paymentMethod = document.getElementById('payment-method').value;
    const mapCoords = document.getElementById('map-coordinates').value;

    if (cart.length === 0) {
        alert("Tu carrito está vacío.");
        return;
    }

    if (!clientName || normalizePhone(clientPhone).length < 8 || !deliveryMethod) {
        alert("Por favor completa tu nombre, un teléfono válido y el método de entrega.");
        return;
    }

    if (deliveryMethod === 'delivery') {
        if (!clientAddress) {
            alert("La dirección escrita es OBLIGATORIA para pedidos a domicilio.");
            document.getElementById('client-address').focus();
            return;
        }

        // Validación final anti-desajuste entre dirección y zona
        const verifiedZone = detectZoneFromAddress(clientAddress);
        if (verifiedZone && deliveryZone !== verifiedZone) {
            zoneSelect.value = verifiedZone;
            deliveryZone = verifiedZone;
            saveAndRenderCart();
            alert(`Se detectó que tu dirección pertenece a "${verifiedZone}". Ajustamos automáticamente tu zona de entrega y el total antes de enviar.`);
        }

        if (!deliveryZone) {
            alert("Por favor selecciona tu zona de entrega.");
            zoneSelect.focus();
            return;
        }
        if (!clientReference) {
            alert("El punto de referencia es OBLIGATORIO para pedidos a domicilio.");
            document.getElementById('client-reference').focus();
            return;
        }
    }

    // Guardar cliente automáticamente para próximos pedidos
    saveCustomerData({
        nombre: clientName,
        telefono: clientPhone,
        zona: deliveryZone,
        direccion: clientAddress,
        puntoReferencia: clientReference,
        mapCoords: mapCoords
    });

    const subtotalOrder = cart.reduce((sum, item) => sum + (item.price * item.quantity), 0);
    const deliveryCost = getSelectedDeliveryCost();
    const totalOrder = (subtotalOrder + deliveryCost).toFixed(2);

    const phone = "50372701971";

    let messageText = `*NUEVO PEDIDO: LA ABUELA COCINA URBANA*\n\n`;
    messageText += `*Cliente:* ${clientName}\n`;
    messageText += `*Teléfono:* ${clientPhone}\n`;

    if (deliveryMethod === 'delivery') {
        messageText += `*Modalidad:* Delivery (${deliveryZone})\n`;
        messageText += `*Dirección:* ${clientAddress}\n`;
        messageText += `*Referencia:* ${clientReference}\n\n`;
    } else if (deliveryMethod === 'mesa') {
        messageText += `*Modalidad:* Consumo en restaurante ${tableNumber ? `(Mesa ${tableNumber})` : ''}\n\n`;
    } else {
        messageText += `*Modalidad:* Para llevar / Retirar en local\n\n`;
    }

    cart.forEach(item => {
        const variantStr = item.variant ? ` (${item.variant})` : '';
        messageText += `• ${item.quantity}x ${item.name}${variantStr} - $${(item.price * item.quantity).toFixed(2)}\n`;
        if (item.extras && item.extras.length > 0) {
            messageText += `   Extras: ${item.extras.map(e => `+${e.qty} ${e.nombre}`).join(', ')}\n`;
        }
        if (item.note) {
            messageText += `   Nota: _${item.note}_\n`;
        }
    });

    if (deliveryCost > 0) {
        messageText += `\n*Subtotal:* $${subtotalOrder.toFixed(2)}\n`;
        messageText += `*Costo de envío (${deliveryZone}):* $${deliveryCost.toFixed(2)}\n`;
    }

    messageText += `\n*TOTAL A PAGAR: $${totalOrder}*\n`;
    messageText += `*Pago:* ${paymentMethod}\n`;

    if (locationDetails) {
        messageText += `*Notas generales:* ${locationDetails}\n`;
    }

    if (deliveryMethod === 'delivery' && mapCoords) {
        messageText += `*Ubicación en mapa:* ${mapCoords}\n`;
    }

    messageText += "\n¡Gracias por preferir a La Abuela!";

    // Preparar datos del pedido para Google Sheets antes de vaciar el carrito
    const orderData = {
        id_pedido: Date.now(),
        fecha: new Date().toLocaleString(),
        cliente: `${clientName} (${clientPhone})`,
        items: cart.map(item => {
            const v = item.variant ? ` [${item.variant}]` : '';
            const ex = (item.extras && item.extras.length) ? ` +${item.extras.map(e => `${e.qty} ${e.nombre}`).join(',')}` : '';
            const n = item.note ? ` (${item.note})` : '';
            return `${item.quantity}x ${item.name}${v}${ex}${n}`;
        }).join(" | "),
        total: totalOrder,
        metodo_entrega: deliveryMethod === 'delivery' ? `Delivery: ${deliveryZone} ($${deliveryCost.toFixed(2)})` : deliveryMethod,
        pago: paymentMethod,
        notas: deliveryMethod === 'delivery' ? `${clientAddress} | Ref: ${clientReference} | ${locationDetails}` : locationDetails
    };

    const url = `https://wa.me/${phone}?text=${encodeURIComponent(messageText)}`;

    const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) && !window.MSStream;
    if (isIOS) {
        const directUrl = `whatsapp://send?phone=${phone}&text=${encodeURIComponent(messageText)}`;
        const startTime = Date.now();
        window.location.href = directUrl;
        setTimeout(() => {
            if (Date.now() - startTime < 1500) window.location.href = url;
        }, 1000);
    } else {
        window.open(url, '_blank');
    }

    // Registro en Google Sheets
    fetch('https://sheetdb.io/api/v1/5r8sg0dmxgzp0', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ data: [orderData] })
    }).catch(error => console.error("Error al registrar en Sheets:", error));

    // Vaciar el carrito automáticamente para evitar duplicados
    cart = [];
    saveAndRenderCart();
    cartSidebar.classList.remove('active');
    cartOverlay.classList.remove('active');
    showToast('✅ ¡Pedido enviado a WhatsApp! Tu carrito se ha vaciado.', false);
}

// ==========================================
// MAPA Y VALIDACIÓN DE COBERTURA
// ==========================================

let map = null;
let marker = null;
let selectedLat = 13.714188;
let selectedLng = -89.107313;
let isMapApiLoaded = false;
let mapInitialized = false;

function initMap() {
    isMapApiLoaded = true;
}

function calculateDistanceKm(lat1, lon1, lat2, lon2) {
    const R = 6371;
    const dLat = (lat2 - lat1) * Math.PI / 180;
    const dLon = (lon2 - lon1) * Math.PI / 180;
    const a = Math.sin(dLat / 2) ** 2 +
              Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
              Math.sin(dLon / 2) ** 2;
    return R * (2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

function updateCoverageStatus() {
    const statusBox = document.getElementById('map-coverage-status');
    const confirmBtn = document.getElementById('btn-confirm-map');
    if (!statusBox) return true;

    const dist = calculateDistanceKm(
        deliveryConfig.restaurantLat,
        deliveryConfig.restaurantLng,
        selectedLat,
        selectedLng
    );

    const withinCoverage = dist <= deliveryConfig.maxRadiusKm;
    if (withinCoverage) {
        statusBox.className = 'map-coverage-status ok';
        statusBox.textContent = `✅ Dentro de zona de cobertura (~${dist.toFixed(1)} km del local).`;
        if (confirmBtn) confirmBtn.disabled = false;
    } else {
        statusBox.className = 'map-coverage-status warn';
        statusBox.textContent = `⚠️ Ubicación a ${dist.toFixed(1)} km (fuera del radio máximo de ${deliveryConfig.maxRadiusKm} km).`;
        if (confirmBtn) confirmBtn.disabled = false;
    }
    return withinCoverage;
}

function openMapModal() {
    const modal = document.getElementById('map-modal');
    const overlay = document.getElementById('map-overlay');
    if (!modal) return;

    selectedLat = deliveryConfig.restaurantLat;
    selectedLng = deliveryConfig.restaurantLng;

    modal.style.display = 'block';
    overlay.classList.add('active');

    setTimeout(() => {
        if (!isMapApiLoaded) {
            alert("El mapa aún está cargando. Espera unos segundos e inténtalo de nuevo.");
            closeMapModal();
            return;
        }

        const mapContainer = document.getElementById("delivery-map");
        if (!mapInitialized) {
            try {
                map = new google.maps.Map(mapContainer, {
                    center: { lat: selectedLat, lng: selectedLng },
                    zoom: 14,
                    mapTypeControl: false,
                    streetViewControl: false,
                    fullscreenControl: false
                });

                marker = new google.maps.Marker({
                    position: { lat: selectedLat, lng: selectedLng },
                    map: map,
                    draggable: true,
                    animation: google.maps.Animation.DROP
                });

                // Círculo visual de cobertura
                new google.maps.Circle({
                    strokeColor: "#D4A847",
                    strokeOpacity: 0.6,
                    strokeWeight: 1.5,
                    fillColor: "#D4A847",
                    fillOpacity: 0.08,
                    map: map,
                    center: { lat: deliveryConfig.restaurantLat, lng: deliveryConfig.restaurantLng },
                    radius: deliveryConfig.maxRadiusKm * 1000
                });

                marker.addListener("dragend", () => {
                    const pos = marker.getPosition();
                    selectedLat = pos.lat();
                    selectedLng = pos.lng();
                    updateCoverageStatus();
                });

                map.addListener("click", (e) => {
                    marker.setPosition(e.latLng);
                    selectedLat = e.latLng.lat();
                    selectedLng = e.latLng.lng();
                    updateCoverageStatus();
                });

                const input = document.getElementById("pac-input");
                if (input && google.maps.places) {
                    const autocomplete = new google.maps.places.Autocomplete(input, {
                        componentRestrictions: { country: ["sv"] }
                    });
                    autocomplete.bindTo("bounds", map);
                    autocomplete.addListener("place_changed", () => {
                        const place = autocomplete.getPlace();
                        if (!place.geometry || !place.geometry.location) return;
                        map.setCenter(place.geometry.location);
                        map.setZoom(16);
                        marker.setPosition(place.geometry.location);
                        selectedLat = place.geometry.location.lat();
                        selectedLng = place.geometry.location.lng();
                        updateCoverageStatus();
                    });
                }

                mapInitialized = true;
                updateCoverageStatus();
            } catch (error) {
                console.error("Error al inicializar el mapa:", error);
                closeMapModal();
            }
        } else {
            google.maps.event.trigger(map, 'resize');
            setTimeout(() => {
                map.setCenter({ lat: selectedLat, lng: selectedLng });
                marker.setPosition({ lat: selectedLat, lng: selectedLng });
                updateCoverageStatus();
            }, 100);
        }
    }, 300);
}

function closeMapModal() {
    const modal = document.getElementById('map-modal');
    const overlay = document.getElementById('map-overlay');
    if (modal) modal.style.display = 'none';
    if (overlay) overlay.classList.remove('active');
}

function findMyLocation(event) {
    if (event) { event.preventDefault(); event.stopPropagation(); }
    const btn = event ? event.currentTarget : null;
    const originalText = btn ? btn.innerHTML : '';
    if (btn) { btn.innerHTML = "⏳ Buscando..."; btn.disabled = true; }

    if (!navigator.geolocation) {
        alert("Tu navegador no soporta geolocalización.");
        if (btn) { btn.innerHTML = originalText; btn.disabled = false; }
        return;
    }

    navigator.geolocation.getCurrentPosition(
        (position) => {
            selectedLat = position.coords.latitude;
            selectedLng = position.coords.longitude;
            const pos = { lat: selectedLat, lng: selectedLng };
            map.setCenter(pos);
            map.setZoom(16);
            marker.setPosition(pos);
            updateCoverageStatus();
            if (btn) {
                btn.innerHTML = "✅ ¡Ubicación encontrada!";
                setTimeout(() => { btn.innerHTML = originalText; btn.disabled = false; }, 2000);
            }
        },
        () => {
            alert("No se pudo obtener tu ubicación. Activa el GPS o mueve el pin manualmente.");
            if (btn) { btn.innerHTML = originalText; btn.disabled = false; }
        },
        { enableHighAccuracy: true, timeout: 15000 }
    );
}

function confirmMapLocation() {
    const dist = calculateDistanceKm(
        deliveryConfig.restaurantLat,
        deliveryConfig.restaurantLng,
        selectedLat,
        selectedLng
    );

    if (dist > deliveryConfig.maxRadiusKm) {
        alert(`Esta ubicación está a ${dist.toFixed(1)} km y supera nuestro radio de cobertura (${deliveryConfig.maxRadiusKm} km).\n\nPor favor selecciona un punto dentro del área marcada o escríbenos directo por WhatsApp para consultar envío especial.`);
        return;
    }

    const googleMapsLink = `https://www.google.com/maps?q=${selectedLat},${selectedLng}`;
    document.getElementById('map-coordinates').value = googleMapsLink;

    const indicator = document.getElementById('map-saved-indicator');
    if (indicator) {
        indicator.textContent = "✅ Ubicación guardada dentro de cobertura";
        indicator.style.display = "block";
    }

    closeMapModal();
}
