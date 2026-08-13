function saoPauloDateKey(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(date);
  const value = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${value.year}-${value.month}-${value.day}`;
}

const state = {
  settings: null,
  products: [],
  categories: [],
  statuses: [],
  me: null,
  route: location.hash.replace("#", "") || "store",
  category: "Todos",
  menuMoment: "all",
  menuSearch: "",
  promoIndex: 0,
  couponIndex: 0,
  cart: loadCart(),
  adminTab: "dashboard",
  adminData: {},
  adminLoading: new Set(),
  editProductId: null,
  customerOrders: [],
  acquisition: loadAcquisition(),
  assistantOpen: false,
  assistantPending: false,
  assistantMessages: loadAssistantMessages(),
  assistantSuggestions: ["Monte algo até R$ 50", "Tem opção sem glúten?", "Onde vocês entregam?"],
  checkout: {
    fulfillment: "delivery",
    deliveryDistrict: "",
    couponCode: "",
    useLoyaltyPoints: false,
    paymentMethod: "mercado_pago",
    requestedDate: "",
    requestedPeriod: "afternoon"
  },
  productionDate: saoPauloDateKey()
};

let staticHostingMode = false;

const app = document.querySelector("#app");
const cartDrawer = document.querySelector("#cartDrawer");
const cartContent = document.querySelector("#cartContent");
const cartCount = document.querySelector("#cartCount");
const authButton = document.querySelector("#authButton");
const modalRoot = document.querySelector("#modalRoot");
const toastRoot = document.querySelector("#toastRoot");
const aiAssistant = document.querySelector("#aiAssistant");
const assistantLauncher = document.querySelector("#assistantLauncher");
const assistantMessages = document.querySelector("#assistantMessages");
const assistantSuggestions = document.querySelector("#assistantSuggestions");
const assistantForm = document.querySelector("#assistantForm");
const assistantInput = document.querySelector("#assistantInput");
let cartLeadSyncTimer = null;
let promoTimer = null;

function loadAssistantMessages() {
  try {
    const saved = JSON.parse(sessionStorage.getItem("boox_delivery_assistant_messages") || "[]");
    if (Array.isArray(saved) && saved.length) {
      return saved
        .filter((message) => ["user", "assistant"].includes(message?.role) && typeof message?.text === "string")
        .slice(-10)
        .map((message) => ({
          role: message.role,
          text: message.text.slice(0, 1200),
          productIds: Array.isArray(message.productIds) ? message.productIds.map(String).slice(0, 3) : [],
          handoff: Boolean(message.handoff)
        }));
    }
  } catch {}
  return [{
    role: "assistant",
    text: "Oi! Sou o assistente da Boox. Posso indicar produtos do cardápio, consultar entregas e ajudar você a montar um pedido.",
    productIds: [],
    handoff: false
  }];
}

function loadAcquisition() {
  const params = new URLSearchParams(location.search);
  let previous = {};
  try {
    previous = JSON.parse(localStorage.getItem("boox_delivery_acquisition") || "{}");
  } catch {
    previous = {};
  }
  let referralSource = "direto";
  try {
    referralSource = document.referrer ? new URL(document.referrer).hostname : "direto";
  } catch {}
  const source = params.get("utm_source") || previous.source || referralSource;
  const acquisition = {
    source: String(source).slice(0, 80),
    medium: String(params.get("utm_medium") || previous.medium || "").slice(0, 80),
    campaign: String(params.get("utm_campaign") || previous.campaign || "").slice(0, 120)
  };
  localStorage.setItem("boox_delivery_acquisition", JSON.stringify(acquisition));
  return acquisition;
}

function analyticsSessionId() {
  let id = localStorage.getItem("boox_delivery_analytics_session");
  if (!id) {
    id = `web_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
    localStorage.setItem("boox_delivery_analytics_session", id);
  }
  return id;
}

function trackEvent(name, details = {}) {
  fetch("/api/events", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    keepalive: true,
    body: JSON.stringify({ name, sessionId: analyticsSessionId(), acquisition: state.acquisition, details })
  }).catch(() => {});
}

const DEFAULT_PRODUCT_IMAGE = "./assets/brand/boox-placeholder.svg";
const imageOptions = [DEFAULT_PRODUCT_IMAGE];

const MENU_MOMENTS = [
  {
    id: "favorites",
    label: "Favoritos da casa",
    description: "Uma seleção curta para decidir sem dúvida."
  },
  {
    id: "meals",
    label: "Quero uma refeição",
    description: "Pratos, sopas e opções mais completas."
  },
  {
    id: "snacks",
    label: "Quero um lanche",
    description: "Lanches, porções e sobremesas para a pausa."
  },
  {
    id: "combos",
    label: "Quero praticidade",
    description: "Combos e kits para pedir de uma vez."
  }
];
const adminTabs = [
  ["dashboard", "Visao geral"],
  ["production", "Central do dia"],
  ["orders", "Pedidos"],
  ["carts", "Carrinhos"],
  ["products", "Produtos"],
  ["customers", "Clientes"],
  ["settings", "Configuracoes"]
];

const adminTabDescriptions = {
  dashboard: "Acompanhe vendas, clientes e o movimento da loja.",
  production: "Priorize o preparo e organize as entregas de hoje.",
  orders: "Consulte pedidos e mantenha cada cliente atualizado.",
  carts: "Recupere oportunidades que ficaram pelo caminho.",
  products: "Atualize o cardapio, precos e disponibilidade.",
  customers: "Conheca sua base e o historico de compras.",
  settings: "Configure a operacao, entregas e seguranca."
};

function loadCart() {
  try {
    return JSON.parse(localStorage.getItem("boox_delivery_cart") || "[]");
  } catch {
    return [];
  }
}

function saveCart() {
  localStorage.setItem("boox_delivery_cart", JSON.stringify(state.cart));
  queueCartLeadSync();
}

function queueCartLeadSync(immediate = false) {
  if (!state.me) return;
  clearTimeout(cartLeadSyncTimer);
  cartLeadSyncTimer = setTimeout(syncCartLead, immediate ? 0 : 800);
}

async function syncCartLead() {
  if (!state.me) return;
  try {
    await api("/api/customer/cart-lead", {
      method: "POST",
      body: JSON.stringify({
        deliveryDistrict: selectedDeliveryDistrict(),
        items: state.cart.map((item) => ({ productId: item.productId, quantity: item.quantity }))
      })
    });
  } catch (error) {
    console.warn("Nao foi possivel sincronizar o carrinho.", error.message);
  }
}

function normalizeText(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

function fallbackImageForCategory() {
  return DEFAULT_PRODUCT_IMAGE;
}

function productImage(product) {
  return product?.image || fallbackImageForCategory(product?.category);
}

function productImageAttrs(product) {
  const fallback = fallbackImageForCategory(product?.category);
  return `src="${escapeHtml(productImage(product))}" data-fallback-src="${escapeHtml(fallback)}"`;
}

function money(cents) {
  return new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format((cents || 0) / 100);
}

function paymentOptions() {
  return state.settings?.paymentMethods?.length
    ? state.settings.paymentMethods
    : [
        { value: "mercado_pago", label: "Mercado Pago" },
        { value: "dinheiro", label: "Dinheiro / troco" }
      ];
}

function paymentText(order) {
  const method = order.paymentLabel || paymentOptions().find((option) => option.value === order.paymentMethod)?.label || "Mercado Pago";
  if (order.paymentMethod === "dinheiro" && order.changeForCents > 0) {
    return `${method} - troco para ${money(order.changeForCents)}`;
  }
  return method;
}

function paymentStatusText(order) {
  const status = order.paymentStatus || (order.paymentMethod === "dinheiro" ? "na_entrega" : "");
  const labels = {
    aguardando_pagamento: "aguardando pagamento",
    pendente: "pagamento pendente",
    pago: "pagamento aprovado",
    recusado: "pagamento nao aprovado",
    devolvido: "pagamento devolvido",
    na_entrega: "pagamento na entrega"
  };
  return labels[status] || "pagamento em analise";
}

function isMercadoPagoPending(order) {
  return order.paymentMethod === "mercado_pago" && order.paymentCheckoutUrl && !["pago", "devolvido"].includes(order.paymentStatus);
}

function checkoutButtonText(paymentMethod, totalCents) {
  if (paymentMethod === "mercado_pago") return `Pagar com Mercado Pago - ${money(totalCents)}`;
  return `Enviar pedido - ${money(totalCents)}`;
}

function checkoutPaymentHint(paymentMethod) {
  if (paymentMethod === "dinheiro") return "O pagamento sera feito na entrega. Informe o troco se precisar.";
  if (state.settings?.mercadoPagoConfigured === false) {
    return "Mercado Pago precisa do token configurado no servidor antes de receber pagamentos.";
  }
  if (state.settings?.mercadoPagoSandbox) return "Voce sera redirecionado para o Mercado Pago em modo de teste.";
  return "Voce sera redirecionado para o ambiente seguro do Mercado Pago.";
}

function deliveryDistricts() {
  return Object.keys(state.settings?.deliveryFeesByDistrict || {});
}

function deliveryFeeForDistrict(district) {
  const fees = state.settings?.deliveryFeesByDistrict || {};
  return fees[district] ?? state.settings?.deliveryFeeCents ?? 0;
}

function promoBanners() {
  const banners = Array.isArray(state.settings?.promoBanners) ? state.settings.promoBanners : [];
  return banners.length
    ? banners
    : [
        { title: "Pedidos online em poucos cliques", subtitle: "Escolha seus favoritos e acompanhe tudo pela área do cliente.", action: "Ver cardápio" }
      ];
}

function activeCoupons() {
  return (state.settings?.coupons || []).filter((coupon) => coupon.active && coupon.code);
}

function couponText(coupon) {
  const minimum = Number(coupon.minSubtotalCents) || 0;
  const value = coupon.type === "fixed" ? money(coupon.valueCents) : `${Number(coupon.value) || 0}%`;
  return `${value} de desconto${minimum ? ` em pedidos acima de ${money(minimum)}` : ""}`;
}

function categoryProducts(category) {
  return state.products.filter((product) => product.active && product.category === category);
}

function categoryImage(category) {
  const featured = categoryProducts(category).find((product) => product.featured) || categoryProducts(category)[0];
  return productImage(featured || { category });
}

function categoryCount(category) {
  if (category === "Todos") return state.products.filter((product) => product.active).length;
  return categoryProducts(category).length;
}

function selectedDeliveryDistrict() {
  const districts = deliveryDistricts();
  const candidate = state.checkout.deliveryDistrict || state.me?.address?.district || districts[0] || "";
  return districts.includes(candidate) ? candidate : districts[0] || "";
}

function selectedFulfillment() {
  return state.checkout.fulfillment || "delivery";
}

function moneyInput(cents) {
  return ((Number(cents) || 0) / 100).toFixed(2);
}

function moneyInputToCents(value) {
  const raw = String(value || "0").trim();
  const normalized = raw.includes(",") ? raw.replace(/\./g, "").replace(",", ".") : raw;
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? Math.max(0, Math.round(parsed * 100)) : 0;
}

function deliveryFeeRows() {
  const entries = Object.entries(state.settings?.deliveryFeesByDistrict || {});
  return [...entries, ["", ""], ["", ""]];
}

function couponRows() {
  const entries = state.settings?.coupons || [];
  return [...entries, null, null];
}

function normalizeCouponCode(code) {
  return String(code || "").trim().toUpperCase().replace(/\s+/g, "");
}

function couponDiscount(code, subtotalCents) {
  const couponCode = normalizeCouponCode(code);
  if (!couponCode) return { couponCode: "", discountCents: 0, message: "" };
  const coupon = (state.settings?.coupons || []).find((entry) => entry.active && normalizeCouponCode(entry.code) === couponCode);
  if (!coupon) return { couponCode, discountCents: 0, message: "Cupom invalido" };
  if (subtotalCents < (Number(coupon.minSubtotalCents) || 0)) {
    return { couponCode, discountCents: 0, message: `Use em pedidos a partir de ${money(coupon.minSubtotalCents)}` };
  }
  const rawDiscount = coupon.type === "fixed"
    ? Number(coupon.valueCents) || 0
    : Math.round(subtotalCents * ((Number(coupon.value) || 0) / 100));
  return { couponCode, discountCents: Math.min(subtotalCents, Math.max(0, rawDiscount)), message: "Cupom aplicado" };
}

function loyaltyRules() {
  const configured = state.settings?.loyalty || {};
  return {
    enabled: configured.enabled !== false,
    earnEveryCents: Math.max(1, Number(configured.earnEveryCents) || 100),
    pointValueCents: Math.max(1, Number(configured.pointValueCents) || 10),
    minimumRedemptionPoints: Math.max(1, Number(configured.minimumRedemptionPoints) || 100),
    maxRedemptionPercent: Math.min(100, Math.max(1, Number(configured.maxRedemptionPercent) || 30))
  };
}

function loyaltyPreview(eligibleSubtotalCents, usePoints = state.checkout.useLoyaltyPoints) {
  const rules = loyaltyRules();
  const availablePoints = Math.max(0, Number(state.me?.loyaltyPoints) || 0);
  const maximumDiscountCents = Math.floor(Math.max(0, eligibleSubtotalCents) * (rules.maxRedemptionPercent / 100));
  const maximumByOrder = Math.floor(maximumDiscountCents / rules.pointValueCents);
  const maximumRedeemablePoints = Math.min(availablePoints, maximumByOrder);
  const canRedeem = rules.enabled && maximumRedeemablePoints >= rules.minimumRedemptionPoints;
  const points = usePoints && canRedeem ? maximumRedeemablePoints : 0;
  return {
    rules,
    availablePoints,
    maximumRedeemablePoints,
    canRedeem,
    points,
    discountCents: points * rules.pointValueCents
  };
}

function loyaltyPointsForPurchase(eligibleCents) {
  const rules = loyaltyRules();
  return rules.enabled ? Math.floor(Math.max(0, eligibleCents) / rules.earnEveryCents) : 0;
}

function timeToMinutes(value) {
  const [hour, minute] = String(value || "00:00").split(":").map((part) => Number.parseInt(part, 10) || 0);
  return hour * 60 + minute;
}

function storeScheduleState(settings = state.settings) {
  const schedule = settings?.businessHours || {
    days: [1, 2, 3, 4, 5],
    open: "09:00",
    close: "16:30",
    timeZone: "America/Sao_Paulo"
  };
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: schedule.timeZone || "America/Sao_Paulo",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false
  });
  const parts = Object.fromEntries(formatter.formatToParts(new Date()).map((part) => [part.type, part.value]));
  const dayMap = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  const day = dayMap[parts.weekday] ?? 0;
  const minutes = (Number(parts.hour) || 0) * 60 + (Number(parts.minute) || 0);
  const open = timeToMinutes(schedule.open || "09:00");
  const close = timeToMinutes(schedule.close || "16:30");
  const isBusinessDay = (schedule.days || [1, 2, 3, 4, 5]).includes(day);
  return {
    open: isBusinessDay && minutes >= open && minutes <= close,
    label: "Segunda a sexta, 09:00 as 16:30"
  };
}

function isStoreOpen() {
  if (state.settings?.maintenanceMode) return false;
  if (state.settings?.openMode === "schedule") {
    return storeScheduleState(state.settings).open;
  }
  return state.settings?.storeOpen !== false;
}

function orderMode() {
  return ["preorder", "ready", "hybrid"].includes(state.settings?.orderMode) ? state.settings.orderMode : "preorder";
}

function orderModeLabel(mode = orderMode()) {
  return {
    preorder: "Sob encomenda",
    ready: "Pronta entrega",
    hybrid: "Encomenda e pronta entrega"
  }[mode] || "Sob encomenda";
}

function effectiveProductOrderType(product) {
  if (orderMode() === "ready") return "ready";
  if (orderMode() === "preorder") return "preorder";
  return product?.orderType === "ready" ? "ready" : "preorder";
}

function productOrderTypeLabel(product) {
  return effectiveProductOrderType(product) === "ready" ? "Pronta entrega" : "Sob encomenda";
}

function configuredProductOrderTypeLabel(product) {
  return {
    inherit: "Segue o modo da loja",
    preorder: "Sob encomenda",
    ready: "Pronta entrega"
  }[product?.orderType || "inherit"];
}

function cartRequiresPreorder() {
  return cartItems().some(({ product }) => effectiveProductOrderType(product) === "preorder");
}

function acceptsPreordersWhenClosed() {
  return state.settings?.acceptPreordersWhenClosed === true && orderMode() !== "ready";
}

function canOrderProduct(product) {
  if (isMaintenanceMode()) return false;
  if (isStoreOpen()) return true;
  return acceptsPreordersWhenClosed() && effectiveProductOrderType(product) === "preorder";
}

function canPlaceCartOrder() {
  if (isMaintenanceMode()) return false;
  if (isStoreOpen()) return true;
  return acceptsPreordersWhenClosed() && cartRequiresPreorder();
}

function canPlaceAnyOrder() {
  if (isMaintenanceMode()) return false;
  if (isStoreOpen()) return true;
  if (!acceptsPreordersWhenClosed()) return false;
  return state.products.some((product) => product.active && effectiveProductOrderType(product) === "preorder");
}

function selectedRequestedDate() {
  const earliest = state.settings?.earliestPreorderDate || "";
  const latest = state.settings?.latestPreorderDate || "";
  const selected = state.checkout.requestedDate || earliest;
  if (selected && (!earliest || selected >= earliest) && (!latest || selected <= latest)) return selected;
  return earliest;
}

function formatDateKey(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ""))) return "";
  return String(value).split("-").reverse().join("/");
}

function requestedPeriodLabel(value) {
  return state.settings?.orderPeriods?.[value] || value || "";
}

function isMaintenanceMode() {
  return Boolean(state.settings?.maintenanceMode);
}

function unavailableMessage() {
  if (isMaintenanceMode()) {
    return state.settings?.maintenanceMessage || "Estamos em manutenção no momento.";
  }
  return state.settings?.closedMessage || "Estamos fechados no momento.";
}

function storeStatusLabel() {
  if (isMaintenanceMode()) return "Em manutenção";
  if (isStoreOpen()) return orderMode() === "preorder" ? "Encomendas abertas" : "Aberto para pedidos";
  return canPlaceAnyOrder() ? "Aceitando encomendas" : "Fechado no momento";
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function formatDate(value) {
  if (!value) return "";
  return new Intl.DateTimeFormat("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit"
  }).format(new Date(value));
}

async function api(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(options.headers || {})
    }
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Algo saiu do fluxo.");
  return data;
}

async function refreshBootstrap() {
  const data = await api("/api/bootstrap");
  state.settings = data.settings;
  state.products = data.products;
  state.categories = ["Todos", ...data.categories];
  state.statuses = data.statuses;
}

async function refreshMe() {
  const data = await api("/api/me");
  state.me = data.user;
}

async function init() {
  try {
    await refreshBootstrap();
    await refreshMe();
  } catch {
    staticHostingMode = true;
    state.settings = {
      businessName: "Boox Delivery",
      tagline: "Configure sua loja para começar a receber pedidos.",
      whatsapp: "",
      instagram: "",
      deliveryAreas: "Área de entrega a configurar",
      orderWindow: "Configure o horário de atendimento",
      storeOpen: false,
      openMode: "manual",
      businessHours: { days: [], open: "09:00", close: "16:30", timeZone: "America/Sao_Paulo", label: "Horário a configurar" },
      maintenanceMode: false,
      maintenanceMessage: "",
      closedMessage: "A loja ainda está sendo configurada.",
      coupons: [],
      promoBanners: [],
      location: { label: "", latitude: null, longitude: null },
      orderMode: "ready",
      productionLeadDays: 0,
      preorderMaxDays: 7,
      dailyOrderLimit: 50,
      acceptPreordersWhenClosed: false,
      preorderNotice: "Configure o prazo e as opções de entrega.",
      loyalty: { enabled: false },
      minimumOrderCents: 0,
      deliveryFeeCents: 0,
      deliveryFeesByDistrict: {},
      paymentMethods: [],
      pickupAddress: "",
      adminNotice: "Esta versão precisa de uma API para ativar a operação.",
      businessHoursLabel: "Horário a configurar",
      unavailableReason: "manual",
      mercadoPagoConfigured: false,
      mercadoPagoSandbox: false
    };
    state.products = [];
    state.categories = [];
    state.statuses = ["recebido", "confirmado", "preparo", "rota", "entregue", "cancelado"];
    state.me = null;
  }
  render();
  startPromoRotation();
  if (state.cart.length) queueCartLeadSync(true);
  handlePaymentReturn();
  trackEvent("page_view", { route: state.route });
}

function startPromoRotation() {
  clearInterval(promoTimer);
  promoTimer = setInterval(() => {
    const banners = promoBanners();
    const coupons = activeCoupons();
    if (state.route !== "store") return;
    if (banners.length > 1) {
      state.promoIndex = (state.promoIndex + 1) % banners.length;
      updatePromoCarousel();
    }
    if (coupons.length > 1) {
      state.couponIndex = (state.couponIndex + 1) % coupons.length;
      updateCouponCarousel();
    }
  }, 5000);
}

function updatePromoCarousel() {
  const banners = promoBanners();
  const track = document.querySelector("[data-promo-track]");
  const dots = document.querySelectorAll(".promo-dots span");
  if (!track || !banners.length) return;
  const index = state.promoIndex % banners.length;
  track.style.transform = `translateX(-${index * 100}%)`;
  dots.forEach((dot, dotIndex) => dot.classList.toggle("is-active", dotIndex === index));
}

function updateCouponCarousel() {
  const coupons = activeCoupons();
  const track = document.querySelector(".coupon-track");
  const chips = document.querySelectorAll(".coupon-chip");
  if (!coupons.length || !chips.length || !track) return;
  const index = state.couponIndex % coupons.length;
  chips.forEach((chip, chipIndex) => chip.classList.toggle("is-active", chipIndex === index));
  const activeChip = chips[index];
  if (!activeChip) return;
  const centeredLeft = activeChip.offsetLeft - (track.clientWidth - activeChip.clientWidth) / 2;
  track.scrollTo({ left: Math.max(0, centeredLeft), behavior: "smooth" });
}

function handlePaymentReturn() {
  const params = new URLSearchParams(location.search);
  const payment = params.get("payment");
  if (!payment) return;
  const messages = {
    success: "Pagamento aprovado. Seu pedido ja esta com a equipe.",
    pending: "Pagamento em analise. A equipe acompanha a confirmacao.",
    failure: "Pagamento nao aprovado. Voce pode tentar novamente em Meus pedidos."
  };
  toast(messages[payment] || "Voltamos do Mercado Pago.");
  history.replaceState(null, "", `${location.pathname}${location.hash || ""}`);
}

function setRoute(route) {
  state.route = route;
  location.hash = route;
  render();
  window.scrollTo({ top: 0, behavior: "smooth" });
  trackEvent("page_view", { route });
}

function updateSeoForRoute() {
  const isPublicStore = state.route === "store";
  const robots = document.querySelector('meta[name="robots"]');
  const title = isPublicStore
    ? "Boox Delivery | Pedidos online"
    : state.route === "admin"
      ? "Área da equipe | Boox Delivery"
      : "Meus pedidos | Boox Delivery";
  document.title = title;
  if (robots) {
    robots.content = isPublicStore
      ? "index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1"
      : "noindex, nofollow";
  }
}

function setAdminTab(tab) {
  state.adminTab = tab;
  render();
}

function isAdmin() {
  return state.me?.role === "admin";
}

function render() {
  if (!["store", "customer", "admin"].includes(state.route)) {
    state.route = "store";
    history.replaceState(null, "", `${location.pathname}#store`);
  }
  updateSeoForRoute();
  syncFooterLinks();
  updateTopbar();
  renderCart();
  renderAssistant();
  document.querySelectorAll("[data-route]").forEach((button) => {
    button.classList.toggle("is-active", button.dataset.route === state.route);
  });

  if (state.route === "customer") {
    app.innerHTML = renderCustomer();
    return;
  }
  if (state.route === "admin") {
    app.innerHTML = renderAdmin();
    return;
  }
  app.innerHTML = renderStore();
}

function updateTopbar() {
  const itemCount = state.cart.reduce((sum, item) => sum + item.quantity, 0);
  cartCount.textContent = itemCount;
  if (state.me) {
    authButton.textContent = state.me.name.split(" ")[0] || "Conta";
    authButton.dataset.action = "logout";
    authButton.title = "Sair da conta";
  } else {
    authButton.textContent = "Entrar";
    authButton.dataset.action = "open-login";
    authButton.title = "Entrar";
  }
}

function saveAssistantMessages() {
  try {
    sessionStorage.setItem("boox_delivery_assistant_messages", JSON.stringify(state.assistantMessages.slice(-10)));
  } catch {}
}

function assistantWhatsAppUrl() {
  const whatsapp = String(state.settings?.whatsapp || "5541995796021").replace(/\D/g, "");
  const text = "Olá! Vim pelo assistente do site e preciso confirmar uma informação.";
  return `https://wa.me/${whatsapp}?text=${encodeURIComponent(text)}`;
}

function assistantProductCard(product) {
  const quantity = cartQuantityForProduct(product.id);
  return `
    <article class="assistant-product">
      <img ${productImageAttrs(product)} alt="${escapeHtml(product.name)}">
      <div>
        <span>${escapeHtml(product.category)}</span>
        <strong>${escapeHtml(product.name)}</strong>
        <small>${money(product.priceCents)}</small>
      </div>
      <button type="button" data-action="assistant-add-product" data-product-id="${escapeHtml(product.id)}">
        ${quantity ? "+1" : "Adicionar"}
      </button>
    </article>
  `;
}

function assistantMessageHtml(message) {
  const products = (message.productIds || [])
    .map((id) => state.products.find((product) => product.id === id && product.active))
    .filter(Boolean);
  return `
    <div class="assistant-message is-${message.role}">
      ${message.role === "assistant" ? `<span class="assistant-message-avatar" aria-hidden="true">D</span>` : ""}
      <div class="assistant-bubble">
        <p>${escapeHtml(message.text).replaceAll("\n", "<br>")}</p>
        ${products.length ? `<div class="assistant-products">${products.map(assistantProductCard).join("")}</div>` : ""}
        ${message.handoff ? `<a class="assistant-handoff" href="${escapeHtml(assistantWhatsAppUrl())}" target="_blank" rel="noopener noreferrer">Confirmar com a equipe <span aria-hidden="true">→</span></a>` : ""}
      </div>
    </div>
  `;
}

function renderAssistant() {
  if (!aiAssistant || !assistantLauncher || !assistantMessages || !assistantSuggestions) return;
  aiAssistant.classList.toggle("is-open", state.assistantOpen);
  aiAssistant.setAttribute("aria-hidden", state.assistantOpen ? "false" : "true");
  assistantLauncher.classList.toggle("is-hidden", state.assistantOpen);
  assistantLauncher.setAttribute("aria-expanded", state.assistantOpen ? "true" : "false");
  assistantMessages.innerHTML = state.assistantMessages.map(assistantMessageHtml).join("") + (state.assistantPending
    ? `<div class="assistant-message is-assistant"><span class="assistant-message-avatar" aria-hidden="true">IA</span><div class="assistant-bubble assistant-typing" aria-label="Assistente está digitando"><i></i><i></i><i></i></div></div>`
    : "");
  assistantSuggestions.innerHTML = state.assistantPending ? "" : state.assistantSuggestions
    .map((suggestion) => `<button type="button" data-action="assistant-prompt" data-prompt="${escapeHtml(suggestion)}">${escapeHtml(suggestion)}</button>`)
    .join("");
  const whatsappLink = document.querySelector("[data-assistant-whatsapp]");
  if (whatsappLink) whatsappLink.href = assistantWhatsAppUrl();
  requestAnimationFrame(() => {
    assistantMessages.scrollTop = assistantMessages.scrollHeight;
  });
}

function openAssistant() {
  state.assistantOpen = true;
  renderAssistant();
  trackEvent("assistant_open", { route: state.route });
  setTimeout(() => assistantInput?.focus(), 80);
}

function closeAssistant() {
  state.assistantOpen = false;
  renderAssistant();
  assistantLauncher?.focus();
}

async function sendAssistantMessage(rawMessage) {
  const message = String(rawMessage || "").trim();
  if (!message || state.assistantPending) return;
  const history = state.assistantMessages.slice(-6).map((entry) => ({ role: entry.role, content: entry.text }));
  state.assistantMessages.push({ role: "user", text: message, productIds: [], handoff: false });
  state.assistantMessages = state.assistantMessages.slice(-10);
  state.assistantSuggestions = [];
  state.assistantPending = true;
  if (assistantInput) {
    assistantInput.value = "";
    assistantInput.style.height = "auto";
  }
  saveAssistantMessages();
  renderAssistant();
  try {
    const data = await api("/api/assistant", {
      method: "POST",
      body: JSON.stringify({
        message,
        history,
        cart: state.cart.map((item) => ({ productId: item.productId, quantity: item.quantity }))
      })
    });
    state.assistantMessages.push({
      role: "assistant",
      text: String(data.reply || "Posso ajudar com outra dúvida?"),
      productIds: (data.products || []).map((product) => product.id),
      handoff: Boolean(data.handoff)
    });
    state.assistantSuggestions = Array.isArray(data.suggestions) && data.suggestions.length
      ? data.suggestions.slice(0, 3)
      : ["Monte algo até R$ 50", "Tem opção sem glúten?", "Onde vocês entregam?"];
    trackEvent("assistant_message", { route: state.route, recommendedProducts: (data.products || []).length });
  } catch (error) {
    state.assistantMessages.push({
      role: "assistant",
      text: error.message || "Não consegui responder agora. Você pode tentar novamente ou falar com a equipe pelo WhatsApp.",
      productIds: [],
      handoff: true
    });
    state.assistantSuggestions = ["Tentar outra pergunta", "Onde vocês entregam?"];
  } finally {
    state.assistantMessages = state.assistantMessages.slice(-10);
    state.assistantPending = false;
    saveAssistantMessages();
    renderAssistant();
    assistantInput?.focus();
  }
}

function activeMenuProducts() {
  const searchTerm = normalizeText(state.menuSearch);
  return state.products
    .map((product, index) => ({ product, index }))
    .filter(({ product }) => {
      if (!product.active) return false;
      const categoryMatch = state.category === "Todos" || product.category === state.category;
      const momentMatch = matchesMenuMoment(product, state.menuMoment);
      const searchMatch = !searchTerm || productMenuText(product).includes(searchTerm);
      return categoryMatch && momentMatch && searchMatch;
    })
    .sort((a, b) => menuSortScore(b.product) - menuSortScore(a.product) || a.index - b.index)
    .map(({ product }) => product);
}

function productMenuText(product) {
  return normalizeText(`${product.name} ${product.description} ${product.category} ${(product.tags || []).join(" ")}`);
}

function matchesMenuMoment(product, moment = "all") {
  if (!moment || moment === "all") return true;
  if (moment === "favorites") return isMenuFavorite(product);
  const text = productMenuText(product);
  if (moment === "meals") return /(prato|refeicao|principal)/.test(text);
  if (moment === "snacks") return /(lanche|porcao|sobremesa)/.test(text);
  if (moment === "combos") return /(combo|kit)/.test(text);
  return true;
}

function curatedMenuProducts() {
  const active = state.products.filter((product) => product.active);
  const candidates = [
    active.find((product) => product.featured),
    active.find((product) => matchesMenuMoment(product, "meals")),
    active.find((product) => matchesMenuMoment(product, "combos")),
    active.find((product) => matchesMenuMoment(product, "snacks")),
    ...active.filter((product) => product.featured)
  ].filter(Boolean);
  return candidates.filter((product, index) => candidates.findIndex((candidate) => candidate.id === product.id) === index).slice(0, 6);
}

function isMenuFavorite(product) {
  return curatedMenuProducts().some((candidate) => candidate.id === product.id);
}

function merchandisingScore(product) {
  const text = productMenuText(product);
  return Number(Boolean(product.featured)) * 10 + Number(/(combo|kit)/.test(text)) * 3;
}

function menuSortScore(product) {
  if (state.menuMoment === "favorites") {
    const index = curatedMenuProducts().findIndex((candidate) => candidate.id === product.id);
    return index < 0 ? 0 : 100 - index;
  }
  return merchandisingScore(product);
}

function menuMomentCount(moment) {
  return state.products.filter((product) => product.active && matchesMenuMoment(product, moment)).length;
}

function productMerchandisingBadges(product) {
  const text = productMenuText(product);
  const badges = [];
  if (isMenuFavorite(product)) badges.push("Destaque da casa");
  if (text.includes("combo")) badges.push("Combo");
  else if (text.includes("kit")) badges.push("Kit");
  return badges.slice(0, 2);
}

function cartQuantityForProduct(productId) {
  return state.cart.find((item) => item.productId === productId)?.quantity || 0;
}

function renderPromoBanners() {
  const banners = promoBanners();
  const index = state.promoIndex % banners.length;
  return `
    <section class="section promo-section">
      <div class="section-inner">
        <div class="promo-carousel" data-promo-carousel>
          <div class="promo-track" data-promo-track style="transform: translateX(-${index * 100}%);">
            ${banners
              .map(
                (banner) => `
                  <article class="promo-banner">
                    <div>
                      <p class="eyebrow">Destaque da loja</p>
                      <h2>${escapeHtml(banner.title)}</h2>
                      <p>${escapeHtml(banner.subtitle)}</p>
                    </div>
                    <button class="primary-button" type="button" data-action="scroll-products">${escapeHtml(banner.action || "Ver cardapio")}</button>
                  </article>`
              )
              .join("")}
          </div>
          <div class="promo-dots" aria-hidden="true">
            ${banners.map((_, dotIndex) => `<span class="${dotIndex === index ? "is-active" : ""}"></span>`).join("")}
          </div>
        </div>
      </div>
    </section>
  `;
}

function renderCouponCarousel() {
  const coupons = activeCoupons();
  if (!coupons.length) return "";
  return `
    <div class="coupon-carousel">
      <div class="coupon-track">
        ${coupons
          .map(
            (coupon, index) => `
              <button class="coupon-chip ${index === state.couponIndex % coupons.length ? "is-active" : ""}" type="button" data-action="use-coupon" data-coupon-code="${escapeHtml(coupon.code)}">
                <strong>${escapeHtml(coupon.code)}</strong>
                <span>${escapeHtml(couponText(coupon))}</span>
              </button>`
          )
          .join("")}
      </div>
    </div>
  `;
}

function renderLocationPanel() {
  const districts = deliveryDistricts().slice(0, 5);
  const rawLatitude = state.settings.location?.latitude;
  const rawLongitude = state.settings.location?.longitude;
  const latitude = Number(rawLatitude);
  const longitude = Number(rawLongitude);
  const hasCoordinates = String(rawLatitude ?? "").trim() !== "" && String(rawLongitude ?? "").trim() !== "" && Number.isFinite(latitude) && Number.isFinite(longitude);
  const mapQuery = hasCoordinates ? `${latitude},${longitude}` : state.settings.pickupAddress || state.settings.deliveryAreas || "Boox Delivery";
  const mapUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(mapQuery)}`;
  return `
    <section class="fulfillment-section" aria-labelledby="fulfillmentTitle">
      <div class="section-inner fulfillment-shell">
        <div class="fulfillment-copy">
          <p class="eyebrow">Entrega e retirada</p>
          <h2 id="fulfillmentTitle">Tudo pensado para chegar fresco até você.</h2>
          <p>Atendemos ${escapeHtml(state.settings.deliveryAreas)}. Retirada em ${escapeHtml(state.settings.pickupAddress || "local a confirmar")}.</p>
        </div>
        <ol class="fulfillment-flow" aria-label="Como funciona o pedido">
          <li><span>01</span><div><strong>Escolha</strong><small>Encontre seus favoritos no cardápio.</small></div></li>
          <li><span>02</span><div><strong>Agende</strong><small>Defina data e período no checkout.</small></div></li>
          <li><span>03</span><div><strong>Receba</strong><small>Acompanhe o pedido pela sua área.</small></div></li>
        </ol>
        <div class="fulfillment-footer">
          <div class="delivery-district-preview">
            ${districts.map((district) => `<span>${escapeHtml(district)} <b>${money(deliveryFeeForDistrict(district))}</b></span>`).join("")}
          </div>
          <a class="text-button" href="${mapUrl}" target="_blank" rel="noopener">Ver localização</a>
        </div>
      </div>
    </section>
  `;
}

function instagramProfileUrl() {
  const url = String(state.settings?.instagram || "").trim();
  return /^https?:\/\//i.test(url) ? url : "#";
}

function syncFooterLinks() {
  const instagramLink = document.querySelector("[data-footer-instagram]");
  if (instagramLink) instagramLink.href = instagramProfileUrl();

  const whatsappLink = document.querySelector("[data-footer-whatsapp]");
  const whatsapp = String(state.settings?.whatsapp || "").replace(/\D/g, "");
  if (whatsappLink && whatsapp) whatsappLink.href = `https://wa.me/${whatsapp}`;
}

function productsForCollection(collection) {
  return state.products.filter((product) => {
    if (!product.active) return false;
    const details = normalizeText(`${product.name} ${product.category} ${(product.tags || []).join(" ")}`);
    if (collection === "combos") return details.includes("combo");
    return details.includes("plano");
  });
}

function renderWellnessCollections() {
  const combos = productsForCollection("combos");
  const plans = productsForCollection("plans");
  const comboProduct = combos.find((product) => normalizeText(product.name).includes("combo")) || combos[0];
  const extendedPlan = plans.find((product) => normalizeText(product.name).includes("duo")) || plans[1] || plans[0];
  const cards = [
    {
      collection: "plans",
      eyebrow: "Escolha da semana",
      title: "Destaques da loja",
      description: "Produtos selecionados para facilitar a escolha dos seus clientes.",
      product: plans[0],
      action: "Conhecer produtos",
      featured: true
    },
    {
      collection: "combos",
      eyebrow: "Para resolver o dia",
      title: comboProduct && normalizeText(comboProduct.name).includes("combo") ? "Combos da casa" : "Escolhas da loja",
      description: "Opções práticas reunidas para facilitar o pedido.",
      product: comboProduct,
      action: comboProduct && normalizeText(comboProduct.name).includes("combo") ? "Ver combos" : "Ver produtos"
    },
    {
      collection: "plans",
      eyebrow: "No seu ritmo",
      title: "Kits da loja",
      description: "Produtos reunidos para tornar o pedido mais simples.",
      product: extendedPlan,
      action: "Ver kits"
    }
  ].filter((card) => card.product);

  if (!cards.length) return "";
  return `
    <section class="wellness-collections" aria-labelledby="wellnessCollectionsTitle">
      <div class="section-inner">
        <div class="curated-head">
          <div>
            <p class="eyebrow">Seleção curada</p>
          <h2 id="wellnessCollectionsTitle">Produtos que facilitam a escolha.</h2>
          </div>
          <p>Combos, kits e destaques organizados para a sua loja.</p>
        </div>
        <div class="curated-grid">
          ${cards
            .map((card) => {
              const canOrder = canOrderProduct(card.product);
              return `
                <article class="curated-card ${card.featured ? "is-featured" : ""}">
                  <div class="curated-media">
                    <img ${productImageAttrs(card.product)} alt="${escapeHtml(card.product.name)}" loading="lazy">
                    <span>${escapeHtml(card.eyebrow)}</span>
                  </div>
                  <div class="curated-body">
                    <div>
                      <h3>${escapeHtml(card.title)}</h3>
                      <p>${escapeHtml(card.description)}</p>
                    </div>
                    <div class="curated-product">
                      <span>${escapeHtml(card.product.name)}</span>
                      <strong>${money(card.product.priceCents)}</strong>
                    </div>
                    <div class="curated-actions">
                      <button class="text-button" type="button" data-action="show-collection" data-collection="${escapeHtml(card.collection)}">${escapeHtml(card.action)}</button>
                      <button class="icon-text-button" type="button" data-action="add-to-cart" data-product-id="${card.product.id}" ${canOrder ? "" : "disabled"}>${canOrder ? "Adicionar" : "Pausado"} <span aria-hidden="true">↗</span></button>
                    </div>
                  </div>
                </article>`;
            })
            .join("")}
        </div>
      </div>
    </section>
  `;
}

function renderReviewCommunity() {
  const instagram = instagramProfileUrl();
  return `
    <section class="community-section" aria-labelledby="reviewCommunityTitle">
      <div class="section-inner community-shell">
        <div class="community-copy">
          <p class="eyebrow">Avaliações e comunidade</p>
          <h2 id="reviewCommunityTitle">O seu pedido também pode inspirar alguém.</h2>
          <p>Conte como foi a sua experiência e acompanhe as novidades da loja no Instagram.</p>
          <a class="primary-button" href="${escapeHtml(instagram)}" target="_blank" rel="noopener noreferrer">Visitar Instagram <span aria-hidden="true">↗</span></a>
        </div>
        <aside class="community-note">
          <span>FEITO PARA A SUA ROTINA</span>
          <h3>Já recebeu um pedido da loja?</h3>
          <p>Marque a gente no seu story ou envie uma mensagem. As próximas avaliações reais podem aparecer por aqui.</p>
          <div class="community-tags"><b>Novidades</b><b>Bastidores</b><b>Clientes</b></div>
        </aside>
      </div>
    </section>
  `;
}

function showProductCollection(collection) {
  const products = productsForCollection(collection);
  const product = products[0];
  if (!product) {
    toast("Nenhuma opcao disponivel nesta colecao no momento.");
    return;
  }
  state.category = product.category;
  state.menuMoment = "all";
  state.menuSearch = "";
  render();
  requestAnimationFrame(() => document.querySelector("#cardapio")?.scrollIntoView({ behavior: "smooth" }));
}

function renderCategoryPhotoRail() {
  const categories = state.categories.filter((category) => category !== "Todos" && categoryCount(category));
  return `
    <div class="category-photo-rail">
      ${categories
        .map(
          (category) => `
            <button type="button" class="category-photo-card ${category === state.category ? "is-active" : ""}" data-category="${escapeHtml(category)}">
              <img src="${escapeHtml(categoryImage(category))}" alt="" loading="lazy">
              <span>${escapeHtml(category)}</span>
              <small>${categoryCount(category)} itens</small>
            </button>`
        )
        .join("")}
    </div>
  `;
}

function renderStore() {
  const featured = curatedMenuProducts();
  const filtered = activeMenuProducts();
  const heroPick = featured[0] || state.products.find((product) => product.active);
  const unavailableNotice = !canPlaceAnyOrder()
    ? `
      <section class="section maintenance-section">
        <div class="section-inner">
          <div class="maintenance-panel ${isMaintenanceMode() ? "is-maintenance" : ""}">
            <div>
              <p class="eyebrow">${isMaintenanceMode() ? "Modo manutenção" : "Pedidos pausados"}</p>
              <h2>${isMaintenanceMode() ? "Estamos ajustando a plataforma" : "Loja fechada no momento"}</h2>
              <p>${escapeHtml(unavailableMessage())}</p>
            </div>
            <button class="ghost-button" type="button" data-route="customer">Meus pedidos</button>
          </div>
        </div>
      </section>`
    : "";

  return `
    <section class="hero">
      <div class="hero-inner">
        <div class="hero-copy">
          <p class="eyebrow">${escapeHtml(state.settings.deliveryAreas)}</p>
          <p class="store-status ${canPlaceAnyOrder() ? "is-open" : "is-closed"}">
            <span></span>${storeStatusLabel()}
          </p>
          <h1>Seu cardápio, do seu jeito.</h1>
          <p class="lead">${escapeHtml(state.settings.tagline)} Organize os pedidos e ofereça uma experiência simples para seus clientes.</p>
          <p class="operation-notice"><strong>${escapeHtml(orderModeLabel())}</strong> · ${escapeHtml(state.settings.preorderNotice || "Escolha sua data no checkout.")}</p>
          <div class="hero-actions">
            <button class="primary-button" type="button" data-action="scroll-products">Montar meu pedido</button>
            <button class="ghost-button" type="button" data-route="customer">Acompanhar pedido</button>
          </div>
          <div class="hero-highlights" aria-label="Diferenciais da loja">
            <span><b>Produção cuidadosa</b><small>Feito sob encomenda.</small></span>
            <span><b>Entrega local</b><small>Frete por bairro.</small></span>
            <span><b>Pedido online</b><small>Fácil de acompanhar.</small></span>
          </div>
        </div>
        ${heroPick ? `
          <aside class="hero-product-card">
            <div class="hero-product-media">
              <img ${productImageAttrs(heroPick)} alt="${escapeHtml(heroPick.name)}">
              <span>Escolha da casa</span>
            </div>
            <div class="hero-product-body">
              <p>Para experimentar hoje</p>
              <h2>${escapeHtml(heroPick.name)}</h2>
              <div>
                <strong>${money(heroPick.priceCents)}</strong>
                <button class="icon-text-button" type="button" data-action="add-to-cart" data-product-id="${heroPick.id}" ${canOrderProduct(heroPick) ? "" : "disabled"}>Adicionar <span aria-hidden="true">↗</span></button>
              </div>
            </div>
          </aside>` : ""}
      </div>
    </section>

    ${unavailableNotice}
    ${renderPromoBanners()}
    ${renderWellnessCollections()}
    ${renderLocationPanel()}

    <section id="cardapio" class="section catalog-section">
      <div class="section-inner">
        <div class="section-head menu-head">
          <div>
            <p class="eyebrow">Pedido online</p>
            <h2>Cardápio</h2>
            <p>Cadastre seus produtos e organize as opções para os clientes encontrarem o que desejam.</p>
          </div>
          <button class="ghost-button" type="button" data-action="open-cart">Abrir carrinho</button>
        </div>
        <div class="menu-summary">
          <span data-menu-count>${filtered.length} itens nesta selecao</span>
          <span>Frete por bairro</span>
          <span>Mercado Pago ou dinheiro</span>
          <span>${escapeHtml(orderModeLabel())}</span>
        </div>
        ${renderCouponCarousel()}
        <section class="menu-journey" aria-labelledby="menuJourneyTitle">
          <div class="menu-journey-head">
            <div>
              <p class="eyebrow">Escolha pelo momento</p>
              <h3 id="menuJourneyTitle">Encontre seu pedido em poucos segundos</h3>
              <p>Comece por uma seleção pronta ou veja o cardápio inteiro.</p>
            </div>
            <button class="text-button ${state.menuMoment === "all" ? "is-active" : ""}" type="button" data-menu-moment="all" aria-pressed="${state.menuMoment === "all"}">Ver tudo</button>
          </div>
          <div class="menu-moment-grid">
            ${MENU_MOMENTS.map(
              (moment) => `
                <button class="menu-moment-card ${state.menuMoment === moment.id ? "is-active" : ""}" type="button" data-menu-moment="${moment.id}" aria-pressed="${state.menuMoment === moment.id}">
                  <strong>${escapeHtml(moment.label)}</strong>
                  <span>${escapeHtml(moment.description)}</span>
                  <small>${menuMomentCount(moment.id)} opções</small>
                </button>`
            ).join("")}
          </div>
        </section>
        <div class="delivery-menu-bar">
          <label class="menu-search">Buscar no cardapio
            <input name="menuSearch" value="${escapeHtml(state.menuSearch)}" placeholder="O que você quer pedir hoje?">
          </label>
          <div class="delivery-store-mini">
            <strong>${escapeHtml(storeStatusLabel())}</strong>
            <span>${escapeHtml(state.settings.businessHoursLabel || state.settings.orderWindow)}</span>
          </div>
        </div>
        <div class="menu-category-label">
          <span>Ou navegue por categoria</span>
          ${state.category !== "Todos" || state.menuMoment !== "all" ? `<button class="text-button small" type="button" data-action="clear-menu-filters">Limpar filtros</button>` : ""}
        </div>
        <div class="category-tabs menu-tabs" aria-label="Categorias do cardápio">
          ${state.categories
            .map(
              (category) => `
                <button type="button" class="${category === state.category ? "is-active" : ""}" data-category="${escapeHtml(category)}">
                  ${escapeHtml(category)} <span>${categoryCount(category)}</span>
                </button>`
            )
            .join("")}
        </div>
        <div class="product-list" data-product-list>
          ${filtered.map(renderProductCard).join("") || `<div class="empty-state">Nenhum produto ativo nesta categoria.</div>`}
        </div>
      </div>
    </section>

    <section class="section">
      <div class="section-inner">
        <div class="section-head">
          <div>
            <p class="eyebrow">Seleção da casa</p>
            <h2>Destaques do cardápio</h2>
            <p>Produtos em destaque para facilitar a escolha.</p>
          </div>
        </div>
        <div class="feature-grid">
          ${featured
            .slice(0, 3)
            .map(
              (product) => `
                <article class="feature-card">
                  <strong>${escapeHtml(product.name)}</strong>
                  <p>${escapeHtml(product.description)}</p>
                  <div class="inline-actions">
                    <button class="text-button small" type="button" data-action="add-to-cart" data-product-id="${product.id}" ${canOrderProduct(product) ? "" : "disabled"}>${canOrderProduct(product) ? `Adicionar ${money(product.priceCents)}` : "Pedidos pausados"}</button>
                  </div>
                </article>`
            )
            .join("")}
        </div>
      </div>
    </section>

    ${renderReviewCommunity()}

    <section class="section green">
      <div class="section-inner">
        <div class="section-head">
          <div>
            <p class="eyebrow">Seu pedido</p>
            <h2>Do seu jeito</h2>
            <p>Você compra com calma, salva seus dados e acompanha o andamento pela área de pedidos.</p>
          </div>
        </div>
        <div class="feature-grid">
          <article class="feature-card"><strong>Escolha fácil</strong><p>Filtre por categoria e encontre os produtos da sua loja.</p></article>
          <article class="feature-card"><strong>Sacola rápida</strong><p>Adicione, revise quantidades e envie seu pedido pelo site ou WhatsApp.</p></article>
          <article class="feature-card"><strong>Acompanhe</strong><p>Depois de pedir, veja o status e mantenha seu histórico sempre à mão.</p></article>
        </div>
      </div>
    </section>
  `;
}

function renderProductCard(product) {
  const canOrder = canOrderProduct(product);
  const quantity = cartQuantityForProduct(product.id);
  const badges = productMerchandisingBadges(product);
  return `
    <article class="product-card ${quantity ? "has-in-cart" : ""}">
      <div class="product-media">
        <img ${productImageAttrs(product)} alt="${escapeHtml(product.name)}" loading="lazy">
        ${badges.length ? `<div class="product-badges">${badges.map((badge) => `<span>${escapeHtml(badge)}</span>`).join("")}</div>` : ""}
      </div>
      <div class="product-body">
        <div>
          <span class="product-category">${escapeHtml(product.category)}</span>
          <h3>${escapeHtml(product.name)}</h3>
          <p>${escapeHtml(product.description)}</p>
        </div>
        <div class="product-tags">
          <span class="order-type-tag" data-order-type="${effectiveProductOrderType(product)}">${escapeHtml(productOrderTypeLabel(product))}</span>
          ${(product.tags || []).slice(0, 3).map((tag) => `<span>${escapeHtml(tag)}</span>`).join("")}
        </div>
      </div>
      <div class="product-side">
        <div class="product-foot">
          <span class="price">${money(product.priceCents)}</span>
          ${quantity
            ? `<div class="menu-quantity-control" aria-label="${quantity} unidade(s) de ${escapeHtml(product.name)} no pedido">
                <button type="button" data-action="cart-dec" data-product-id="${product.id}" aria-label="Remover uma unidade de ${escapeHtml(product.name)}">−</button>
                <span><strong>${quantity}</strong><small>no pedido</small></span>
                <button type="button" data-action="cart-inc" data-product-id="${product.id}" aria-label="Adicionar mais uma unidade de ${escapeHtml(product.name)}">+</button>
              </div>`
            : `<button class="primary-button small" type="button" data-action="add-to-cart" data-product-id="${product.id}" ${canOrder ? "" : "disabled"}>
                ${canOrder ? "Adicionar" : "Pausado"}
              </button>`}
        </div>
      </div>
    </article>
  `;
}

function updateMenuResults() {
  const filtered = activeMenuProducts();
  const list = document.querySelector("[data-product-list]");
  const count = document.querySelector("[data-menu-count]");
  if (count) count.textContent = `${filtered.length} itens nesta selecao`;
  if (list) {
    list.innerHTML = filtered.map(renderProductCard).join("") || `<div class="empty-state">Nenhum produto ativo nesta categoria.</div>`;
  }
}

function renderCustomer() {
  if (!state.me) {
    return `
      <section class="page-wrap">
        <div class="page-title">
          <div>
            <p class="eyebrow">Area do cliente</p>
            <h1>Entre para acompanhar seus pedidos</h1>
            <p>Com sua conta, você salva seus dados, finaliza mais rápido e acompanha o status.</p>
          </div>
        </div>
        <div class="auth-card">
          <h2>Login ou cadastro</h2>
          <p class="muted">Entre para ver seus pedidos e finalizar novas compras com mais agilidade.</p>
          <div class="inline-actions">
            <button class="primary-button" type="button" data-action="open-login">Entrar</button>
            <button class="ghost-button" type="button" data-action="open-register">Criar conta</button>
          </div>
        </div>
      </section>
    `;
  }

  const ordersMarkup = renderCustomerOrders();
  const address = state.me.address || {};
  const districts = deliveryDistricts();
  if (!state.checkout.deliveryDistrict && districts.includes(address.district)) {
    state.checkout.deliveryDistrict = address.district;
  }
  const selectedDistrict = selectedDeliveryDistrict();
  const fulfillment = selectedFulfillment();
  const totals = cartTotals({ fulfillment, deliveryDistrict: selectedDistrict });
  const cartTotal = totals.total;
  const loyalty = totals.loyalty;
  const loyaltyShortfall = Math.max(0, loyalty.rules.minimumRedemptionPoints - loyalty.availablePoints);
  const loyaltyTransactions = (state.me.loyaltyTransactions || []).slice(0, 4);
  const methods = paymentOptions();
  const selectedPayment = methods.some((option) => option.value === state.checkout.paymentMethod)
    ? state.checkout.paymentMethod
    : methods[0]?.value || "mercado_pago";
  const requiresPreorder = cartRequiresPreorder();
  const requestedDate = selectedRequestedDate();
  const periodEntries = Object.entries(state.settings.orderPeriods || { morning: "Manha", afternoon: "Tarde" });
  const selectedPeriod = periodEntries.some(([value]) => value === state.checkout.requestedPeriod)
    ? state.checkout.requestedPeriod
    : periodEntries[0]?.[0] || "afternoon";
  const districtOptions = districts.length
    ? districts.map((district) => `<option value="${escapeHtml(district)}" ${district === selectedDistrict ? "selected" : ""}>${escapeHtml(district)} - ${money(deliveryFeeForDistrict(district))}</option>`).join("")
    : `<option value="">Informe seu bairro</option>`;
  const checkoutMarkup = state.cart.length && !canPlaceCartOrder()
    ? `
          <div class="panel-block store-closed-box">
            <div class="panel-title">
              <div>
                <p class="eyebrow">Loja fechada</p>
                <h2>Pedidos pausados</h2>
                <p>${escapeHtml(unavailableMessage())}</p>
              </div>
            </div>
            <button class="ghost-button" type="button" data-action="whatsapp-cart">Falar no WhatsApp</button>
          </div>`
    : state.cart.length
    ? `
          <form class="panel-block" data-form="order">
            <div class="panel-title">
              <div>
                <p class="eyebrow">Finalizar compra</p>
                <h2>${requiresPreorder ? "Agendar encomenda" : "Enviar pedido"}</h2>
                <p>${state.settings.orderWindow} · pedido mínimo ${money(state.settings.minimumOrderCents)} · entrega a partir de ${money(deliveryFeeForDistrict(selectedDistrict))}</p>
              </div>
            </div>
            <div class="form-grid">
              <label>Entrega
                <select name="fulfillment">
                  <option value="delivery" ${fulfillment === "delivery" ? "selected" : ""}>Entrega</option>
                  <option value="pickup" ${fulfillment === "pickup" ? "selected" : ""}>Retirada</option>
                </select>
              </label>
              <label>Bairro da entrega
                <select name="deliveryDistrict">
                  ${districtOptions}
                </select>
              </label>
              <label>Pagamento
                <select name="paymentMethod">
                  ${methods.map((option) => `<option value="${escapeHtml(option.value)}" ${option.value === selectedPayment ? "selected" : ""}>${escapeHtml(option.label)}</option>`).join("")}
                </select>
              </label>
              <label data-change-wrapper ${selectedPayment === "dinheiro" ? "" : "hidden"}>Troco para quanto?
                <input name="changeFor" placeholder="Ex: 50,00">
              </label>
              <p class="payment-hint full" data-payment-hint>${escapeHtml(checkoutPaymentHint(selectedPayment))}</p>
              ${
                requiresPreorder
                  ? `
                    <div class="preorder-box full">
                      <div>
                        <strong>Sob encomenda</strong>
                        <p>${escapeHtml(state.settings.preorderNotice || "Escolha a data desejada.")} Prazo minimo: ${Number(state.settings.productionLeadDays) || 0} dia(s) util(eis).</p>
                      </div>
                      <div class="form-grid">
                        <label>Data desejada
                          <input name="requestedDate" type="date" value="${escapeHtml(requestedDate)}" min="${escapeHtml(state.settings.earliestPreorderDate || "")}" max="${escapeHtml(state.settings.latestPreorderDate || "")}" required>
                        </label>
                        <label>Periodo
                          <select name="requestedPeriod" required>
                            ${periodEntries.map(([value, label]) => `<option value="${escapeHtml(value)}" ${value === selectedPeriod ? "selected" : ""}>${escapeHtml(label)}</option>`).join("")}
                          </select>
                        </label>
                      </div>
                    </div>`
                  : `<p class="ready-order-hint full"><strong>Pronta entrega</strong> A equipe confirmara o preparo e a saida do pedido.</p>`
              }
              <label class="full">Cupom de desconto
                <input name="couponCode" value="${escapeHtml(state.checkout.couponCode || "")}" placeholder="Ex: CUPOM10">
              </label>
              ${loyalty.rules.enabled ? `
                <div class="loyalty-redeem full ${loyalty.canRedeem ? "can-redeem" : ""}">
                  <label>
                    <input name="useLoyaltyPoints" type="checkbox" ${state.checkout.useLoyaltyPoints && loyalty.canRedeem ? "checked" : ""} ${loyalty.canRedeem ? "" : "disabled"}>
                    <span>
                      <strong>${loyalty.canRedeem ? `Usar ${loyalty.maximumRedeemablePoints} pontos` : "Usar pontos neste pedido"}</strong>
                      <small>${loyalty.canRedeem
                        ? `Economize até ${money(loyalty.maximumRedeemablePoints * loyalty.rules.pointValueCents)}`
                        : loyaltyShortfall
                          ? `Faltam ${loyaltyShortfall} pontos para liberar o resgate`
                          : "Aumente o pedido para liberar o resgate"}</small>
                    </span>
                  </label>
                </div>` : ""}
              <label class="full">Observações<textarea name="notes" placeholder="Ex: entregar no período da tarde"></textarea></label>
            </div>
            <div class="checkout-summary" data-checkout-summary>
              <div class="cart-total"><span>Subtotal</span><strong data-checkout-subtotal>${money(totals.subtotal)}</strong></div>
              <div class="cart-total"><span data-checkout-delivery-label>${fulfillment === "pickup" ? "Retirada" : `Frete - ${escapeHtml(selectedDistrict || "bairro")}`}</span><strong data-checkout-delivery>${money(totals.delivery)}</strong></div>
              <div class="cart-total"><span>Desconto</span><strong data-checkout-discount>${totals.discount ? `-${money(totals.discount)}` : money(0)}</strong></div>
              <p class="coupon-message" data-checkout-coupon-message>${escapeHtml(totals.coupon.message)}</p>
              ${loyalty.rules.enabled ? `<div class="cart-total loyalty-discount-line" data-checkout-loyalty-row ${totals.loyaltyDiscount ? "" : "hidden"}><span>Desconto em pontos</span><strong data-checkout-loyalty-discount>${totals.loyaltyDiscount ? `-${money(totals.loyaltyDiscount)}` : money(0)}</strong></div>` : ""}
              <div class="cart-total total-line"><span>Total</span><strong data-checkout-total>${money(totals.total)}</strong></div>
              ${loyalty.rules.enabled ? `<p class="loyalty-earn-hint" data-loyalty-earn>Este pedido rende ${totals.pointsToEarn} ponto(s) quando for entregue.</p>` : ""}
            </div>
            <div class="inline-actions">
              <button class="primary-button" type="submit" data-checkout-button>${checkoutButtonText(selectedPayment, totals.total)}</button>
              <button class="ghost-button" type="button" data-action="whatsapp-cart">Enviar no WhatsApp</button>
            </div>
          </form>`
    : "";

  return `
    <section class="page-wrap">
      <div class="page-title">
        <div>
          <p class="eyebrow">Area do cliente</p>
          <h1>Oi, ${escapeHtml(state.me.name.split(" ")[0])}</h1>
          <p>Seu perfil, endereco salvo, carrinho e historico ficam organizados aqui.</p>
        </div>
        <button class="ghost-button" type="button" data-action="logout">Sair</button>
      </div>

      <div class="customer-layout">
        <aside class="panel">
          ${loyalty.rules.enabled ? `
            <div class="panel-block loyalty-wallet">
              <div class="loyalty-wallet-top">
                <div>
                  <p class="eyebrow">Programa de fidelidade</p>
                  <strong>${loyalty.availablePoints}</strong>
                  <span>pontos disponíveis</span>
                </div>
                <b>até ${money(loyalty.availablePoints * loyalty.rules.pointValueCents)}</b>
              </div>
              <div class="loyalty-progress" aria-label="Progresso para resgate">
                <span style="width: ${Math.min(100, Math.round((loyalty.availablePoints / loyalty.rules.minimumRedemptionPoints) * 100))}%"></span>
              </div>
              <p>${loyalty.canRedeem || loyalty.availablePoints >= loyalty.rules.minimumRedemptionPoints
                ? "Seu saldo já pode virar desconto em pedidos elegíveis."
                : `Faltam ${loyaltyShortfall} pontos para o primeiro resgate.`}</p>
              <small>Você ganha 1 ponto a cada ${money(loyalty.rules.earnEveryCents)} em produtos. O crédito entra quando o pedido é entregue.</small>
              ${loyaltyTransactions.length ? `
                <div class="loyalty-history">
                  ${loyaltyTransactions.map((transaction) => `
                    <div>
                      <span>${escapeHtml(transaction.description || "Movimento de pontos")}</span>
                      <strong class="${Number(transaction.points) >= 0 ? "is-positive" : ""}">${Number(transaction.points) >= 0 ? "+" : ""}${Number(transaction.points) || 0}</strong>
                    </div>`).join("")}
                </div>` : ""}
            </div>` : ""}
          <div class="panel-block">
            <div class="panel-title">
              <div>
                <p class="eyebrow">Resumo</p>
                <h2>${money(cartTotal)}</h2>
                  <p>Sacola atual</p>
              </div>
            </div>
            <button class="primary-button" type="button" data-action="open-cart">Revisar carrinho</button>
          </div>

          <form class="panel-block" data-form="profile">
            <div class="panel-title">
              <div>
                <p class="eyebrow">Cadastro</p>
                <h2>Perfil</h2>
              </div>
            </div>
            <div class="form-grid">
              <label class="full">Nome<input name="name" value="${escapeHtml(state.me.name)}" required></label>
              <label class="full">Telefone<input name="phone" value="${escapeHtml(state.me.phone || "")}" required></label>
              <label>Rua<input name="street" value="${escapeHtml(address.street || "")}"></label>
              <label>Numero<input name="number" value="${escapeHtml(address.number || "")}"></label>
              <label>Bairro<input name="district" value="${escapeHtml(address.district || "")}"></label>
              <label>Cidade<input name="city" value="${escapeHtml(address.city || "")}"></label>
              <label class="full">Referencia<input name="reference" value="${escapeHtml(address.reference || "")}"></label>
            </div>
            <div class="inline-actions">
              <button class="primary-button small" type="submit">Salvar perfil</button>
            </div>
          </form>
        </aside>

        <div class="panel">
          ${checkoutMarkup}

          <div class="panel-block">
            <div class="panel-title">
              <div>
                <p class="eyebrow">Historico</p>
                <h2>Meus pedidos</h2>
              </div>
            </div>
            <div id="customerOrders" class="order-list">${ordersMarkup}</div>
          </div>
        </div>
      </div>
    </section>
  `;
}

function renderCustomerOrders() {
  loadCustomerOrders();
  return `<div class="loading">Carregando pedidos...</div>`;
}

async function loadCustomerOrders() {
  if (!state.me) return;
  try {
    const data = await api("/api/customer/orders");
    state.customerOrders = data.orders;
    const container = document.querySelector("#customerOrders");
    if (!container) return;
    container.innerHTML =
      data.orders.map((order) => renderOrderCardEnhanced(order, false)).join("") || `<div class="empty-state">Você ainda não tem pedidos pelo site.</div>`;
  } catch (error) {
    toast(error.message);
  }
}

function renderOrderCard(order, admin = false) {
  return `
    <article class="order-card">
      <div class="order-top">
        <div>
          <h3>${escapeHtml(order.number)}</h3>
          <p>${escapeHtml(order.customerName)} · ${formatDate(order.createdAt)}</p>
        </div>
        <span class="status-pill" data-status="${escapeHtml(order.status)}">${escapeHtml(order.status)}</span>
      </div>
      <p class="order-meta">
        ${order.fulfillment === "pickup" ? "Retirada" : `Entrega${order.deliveryDistrict ? ` em ${escapeHtml(order.deliveryDistrict)}` : ""}`}
        · Pagamento: ${escapeHtml(paymentText(order))}
        ${order.deliveryFeeCents ? ` · Taxa: ${money(order.deliveryFeeCents)}` : ""}
      </p>
      <div style="margin-top: 12px;">
        ${order.items
          .map(
            (item) => `
              <div class="line-item">
                <span>${item.quantity}x ${escapeHtml(item.name)}</span>
                <strong>${money(item.priceCents * item.quantity)}</strong>
              </div>`
          )
          .join("")}
      </div>
      <div class="cart-total" style="margin-top: 12px;">
        <strong>Total</strong>
        <strong>${money(order.totalCents)}</strong>
      </div>
      ${
        admin && isAdmin()
          ? `<div class="inline-actions">
              <select data-action="order-status" data-order-id="${order.id}">
                ${state.statuses.map((status) => `<option value="${status}" ${status === order.status ? "selected" : ""}>${status}</option>`).join("")}
              </select>
            </div>`
          : ""
      }
    </article>
  `;
}

function renderOrderCardEnhanced(order, admin = false) {
  const paymentAction = isMercadoPagoPending(order)
    ? `<a class="primary-button small" href="${escapeHtml(order.paymentCheckoutUrl)}" target="_blank" rel="noopener">Pagar Mercado Pago</a>`
    : "";
  const courierAction = admin && order.courierNotification?.whatsappUrl
    ? `<a class="primary-button small" href="${escapeHtml(order.courierNotification.whatsappUrl)}" target="_blank" rel="noopener">Enviar entrega ao ${escapeHtml(order.courierNotification.courierName || "motoboy")}</a>`
    : "";
  const meta = [
    order.fulfillment === "pickup" ? "Retirada" : `Entrega${order.deliveryDistrict ? ` em ${escapeHtml(order.deliveryDistrict)}` : ""}`,
    order.orderType === "preorder"
      ? `Encomenda para ${escapeHtml(formatDateKey(order.requestedDate))}${order.requestedPeriodLabel ? ` - ${escapeHtml(order.requestedPeriodLabel)}` : ""}`
      : "Pronta entrega",
    `Pagamento: ${escapeHtml(paymentText(order))} (${escapeHtml(paymentStatusText(order))})`,
    order.deliveryFeeCents ? `Taxa: ${money(order.deliveryFeeCents)}` : "",
    order.discountCents ? `Cupom ${escapeHtml(order.couponCode || "")}: -${money(order.discountCents)}` : "",
    order.loyaltyPointsRedeemed ? `${order.loyaltyPointsRedeemed} pontos usados: -${money(order.loyaltyDiscountCents || 0)}` : "",
    order.loyaltyPointsAwarded ? `+${order.loyaltyPointsAwarded} pontos creditados` : order.loyaltyPointsToEarn ? `+${order.loyaltyPointsToEarn} pontos após a entrega` : ""
  ].filter(Boolean).join(" - ");
  return `
    <article class="order-card">
      <div class="order-top">
        <div>
          <h3>${escapeHtml(order.number)}</h3>
          <p>${escapeHtml(order.customerName)} - ${formatDate(order.createdAt)}</p>
        </div>
        <span class="status-pill" data-status="${escapeHtml(order.status)}">${escapeHtml(order.status)}</span>
      </div>
      <p class="order-meta">${meta}</p>
      <div style="margin-top: 12px;">
        ${(order.items || [])
          .map(
            (item) => `
              <div class="line-item">
                <span>${item.quantity}x ${escapeHtml(item.name)}</span>
                <strong>${money(item.priceCents * item.quantity)}</strong>
              </div>`
          )
          .join("")}
      </div>
      <div class="cart-total" style="margin-top: 12px;">
        <strong>Total</strong>
        <strong>${money(order.totalCents)}</strong>
      </div>
      ${
        admin && isAdmin()
          ? `<div class="inline-actions">
              <select data-action="order-status" data-order-id="${order.id}">
                ${state.statuses.map((status) => `<option value="${status}" ${status === order.status ? "selected" : ""}>${status}</option>`).join("")}
              </select>
              ${courierAction}
            </div>`
          : `<div class="inline-actions">${paymentAction}<button class="ghost-button small" type="button" data-action="reorder" data-order-id="${order.id}">Repetir pedido</button></div>`
      }
    </article>
  `;
}

function renderAdmin() {
  if (!isAdmin()) {
    return `
      <section class="page-wrap">
        <div class="page-title">
          <div>
            <p class="eyebrow">Administrativo</p>
            <h1>Painel da Boox Delivery</h1>
            <p>Entre com a conta administrativa para gerenciar loja, pedidos, clientes e configuracoes.</p>
          </div>
        </div>
        <div class="auth-card">
          <h2>Acesso restrito</h2>
          <p class="muted">Use seu email, senha e código interno da equipe.</p>
          ${loginFormHtml("Entrar na equipe", { admin: true })}
        </div>
      </section>
    `;
  }

  const tab = state.adminTab;
  const activeTab = adminTabs.find(([id]) => id === tab);
  const activeTabLabel = activeTab ? activeTab[1] : "Visao geral";
  return `
    <section class="page-wrap admin-workspace">
      <div class="admin-header">
        <div class="admin-heading">
          <span class="admin-heading-mark" aria-hidden="true">DO</span>
          <div>
            <p class="eyebrow">Area da equipe</p>
            <h1>${escapeHtml(activeTabLabel)}</h1>
            <p>${escapeHtml(adminTabDescriptions[tab] || state.settings.adminNotice)}</p>
          </div>
        </div>
        <div class="admin-header-actions">
          <span class="admin-session"><i aria-hidden="true"></i> Sessao ativa</span>
          <button class="ghost-button small" type="button" data-action="logout">Sair</button>
        </div>
      </div>

      <div class="admin-layout">
        <aside class="side-menu admin-menu" aria-label="Navegacao da equipe">
          <p class="admin-menu-label">Menu</p>
          ${adminTabs.map(([id, label]) => `<button type="button" class="${tab === id ? "is-active" : ""}" data-admin-tab="${id}" ${tab === id ? 'aria-current="page"' : ""}><span class="admin-menu-dot" aria-hidden="true"></span><span>${label}</span></button>`).join("")}
          <div class="admin-menu-note"><strong>Boox Delivery</strong><span>${escapeHtml(state.settings.adminNotice || "Painel de operacao")}</span></div>
        </aside>
        <main class="panel admin-content" aria-label="${escapeHtml(activeTabLabel)}">${renderAdminTab(tab)}</main>
      </div>
    </section>
  `;
}

function renderAdminTab(tab) {
  if (tab === "products") return renderAdminProducts();
  if (tab === "settings") return renderAdminSettings();
  const data = state.adminData[tab];
  if (!data) {
    loadAdminData(tab);
    return `<div class="panel-block loading">Carregando ${escapeHtml(tab)}...</div>`;
  }
  if (tab === "orders") return renderAdminOrders(data.orders);
  if (tab === "production") return renderProductionCenter(data.orders);
  if (tab === "carts") return renderAdminCartLeads(data.cartLeads);
  if (tab === "customers") return renderAdminCustomers(data.customers);
  return renderAdminDashboard(data);
}

async function loadAdminData(tab) {
  if (state.adminLoading.has(tab)) return;
  state.adminLoading.add(tab);
  const endpoint = {
    dashboard: "/api/admin/dashboard",
    production: "/api/admin/orders",
    orders: "/api/admin/orders",
    carts: "/api/admin/cart-leads",
    customers: "/api/admin/customers"
  }[tab];
  if (!endpoint) return;
  try {
    state.adminData[tab] = await api(endpoint);
    render();
  } catch (error) {
    toast(error.message);
  } finally {
    state.adminLoading.delete(tab);
  }
}

function orderProductionDate(order) {
  if (order.requestedDate) return order.requestedDate;
  try {
    return saoPauloDateKey(new Date(order.createdAt));
  } catch {
    return String(order.createdAt || "").slice(0, 10);
  }
}

function productionStatusLabel(status) {
  return {
    recebido: "A confirmar",
    confirmado: "Confirmado",
    preparo: "Em producao",
    rota: "Saiu para entrega",
    entregue: "Concluido",
    cancelado: "Cancelado"
  }[status] || status;
}

function renderProductionCenter(orders) {
  const selectedDate = state.productionDate;
  const dayOrders = (orders || []).filter((order) => orderProductionDate(order) === selectedDate && order.status !== "cancelado");
  const activeOrders = dayOrders.filter((order) => order.status !== "entregue");
  const productTotals = new Map();
  for (const order of activeOrders) {
    for (const item of order.items || []) {
      const current = productTotals.get(item.name) || { name: item.name, quantity: 0 };
      current.quantity += Number(item.quantity) || 0;
      productTotals.set(item.name, current);
    }
  }
  const products = [...productTotals.values()].sort((a, b) => b.quantity - a.quantity || a.name.localeCompare(b.name));
  const deliveries = dayOrders.filter((order) => order.fulfillment !== "pickup").length;
  const pickups = dayOrders.length - deliveries;
  const waiting = dayOrders.filter((order) => order.status === "recebido").length;
  const inProduction = dayOrders.filter((order) => ["confirmado", "preparo"].includes(order.status)).length;
  const completed = dayOrders.filter((order) => order.status === "entregue").length;
  const periodGroups = [["morning", "Manha"], ["afternoon", "Tarde"], ["unscheduled", "Sem periodo"]];
  return `
    <div class="production-toolbar panel-block">
      <div><p class="eyebrow">Operacao</p><h2>Central do dia</h2><p>Organize o preparo, as retiradas e as entregas em uma unica tela.</p></div>
      <label>Data da producao<input type="date" value="${escapeHtml(selectedDate)}" data-action="production-date"></label>
    </div>
    <div class="production-metrics">
      <article><span>Pedidos</span><strong>${dayOrders.length}</strong><small>${waiting} aguardando confirmacao</small></article>
      <article><span>Em andamento</span><strong>${inProduction}</strong><small>${completed} concluido(s)</small></article>
      <article><span>Entregas</span><strong>${deliveries}</strong><small>${pickups} retirada(s)</small></article>
      <article><span>Itens a produzir</span><strong>${products.reduce((sum, item) => sum + item.quantity, 0)}</strong><small>${products.length} produto(s)</small></article>
    </div>
    ${waiting ? `<div class="production-alert" role="status"><strong>Atencao:</strong> ${waiting} pedido(s) ainda precisam ser confirmados para esta data.</div>` : ""}
    <div class="production-layout">
      <section class="panel-block production-summary">
        <div class="panel-title"><div><p class="eyebrow">Lista consolidada</p><h2>O que produzir</h2></div></div>
        <div class="production-products">${products.map((item) => `<div><span>${escapeHtml(item.name)}</span><strong>${item.quantity} un.</strong></div>`).join("") || `<div class="empty-state">Nenhum item pendente para esta data.</div>`}</div>
      </section>
      <section class="panel-block">
        <div class="panel-title"><div><p class="eyebrow">Agenda</p><h2>Pedidos do dia</h2></div></div>
        <div class="production-periods">
          ${periodGroups.map(([period, label]) => {
            const periodOrders = dayOrders.filter((order) => period === "unscheduled" ? !order.requestedPeriod : order.requestedPeriod === period);
            if (!periodOrders.length) return "";
            return `<section class="production-period"><h3>${label}<span>${periodOrders.length}</span></h3><div>${periodOrders.map(renderProductionOrder).join("")}</div></section>`;
          }).join("") || `<div class="empty-state">Nenhum pedido programado para ${escapeHtml(formatDateKey(selectedDate))}.</div>`}
        </div>
      </section>
    </div>`;
}

function renderProductionOrder(order) {
  const destination = order.fulfillment === "pickup" ? "Retirada" : `Entrega${order.deliveryDistrict ? ` - ${escapeHtml(order.deliveryDistrict)}` : ""}`;
  return `<article class="production-order">
    <div class="production-order-main"><div><strong>${escapeHtml(order.number)}</strong><span>${escapeHtml(order.customerName)}</span></div><span class="production-destination">${destination}</span></div>
    <p>${(order.items || []).map((item) => `${item.quantity}x ${escapeHtml(item.name)}`).join(" · ")}</p>
    <div class="production-order-actions"><span class="status-pill" data-status="${escapeHtml(order.status)}">${escapeHtml(productionStatusLabel(order.status))}</span><label><select aria-label="Atualizar status de ${escapeHtml(order.number)}" data-action="order-status" data-order-id="${order.id}">${state.statuses.map((status) => `<option value="${status}" ${status === order.status ? "selected" : ""}>${productionStatusLabel(status)}</option>`).join("")}</select></label></div>
  </article>`;
}

function renderAdminDashboard(data) {
  const funnel = data.funnel || {};
  return `
    <div class="dashboard-grid" aria-label="Resumo da operacao">
      <article class="dash-card is-orders"><div class="dash-card-top"><p>Pedidos</p><span aria-hidden="true">01</span></div><strong>${data.metrics.orders}</strong><p><b>${data.metrics.todayOrders}</b> recebidos hoje</p></article>
      <article class="dash-card is-revenue"><div class="dash-card-top"><p>Faturamento</p><span aria-hidden="true">02</span></div><strong>${money(data.metrics.revenueCents)}</strong><p>Pedidos validos no periodo</p></article>
      <article class="dash-card is-customers"><div class="dash-card-top"><p>Clientes</p><span aria-hidden="true">03</span></div><strong>${data.metrics.customers}</strong><p><b>${data.metrics.activeProducts}</b> produtos disponiveis</p></article>
      <article class="dash-card is-carts"><div class="dash-card-top"><p>Carrinhos</p><span aria-hidden="true">04</span></div><strong>${data.metrics.abandonedCarts || 0}</strong><p><b>${data.metrics.activeCarts || 0}</b> ainda ativos</p></article>
    </div>
    <div class="panel-block funnel-panel">
      <div class="panel-title"><div><p class="eyebrow">Conversao - ultimos 30 dias</p><h2>Funil do site</h2></div></div>
      <div class="funnel-grid">
        <div><strong>${funnel.visitors || 0}</strong><span>visitantes</span></div>
        <div><strong>${funnel.addToCart || 0}</strong><span>adicionaram ao carrinho</span></div>
        <div><strong>${funnel.checkouts || 0}</strong><span>iniciaram checkout</span></div>
        <div><strong>${funnel.purchases || 0}</strong><span>compraram</span></div>
        <div><strong>${funnel.conversionRate || 0}%</strong><span>conversao</span></div>
      </div>
      <div class="source-list">${(data.sources || []).map((item) => `<span><b>${escapeHtml(item.source)}</b>${item.orders} pedido(s) · ${money(item.revenueCents)}</span>`).join("") || "<span>A origem das proximas vendas aparecera aqui.</span>"}</div>
    </div>
    <div class="split-grid">
      <div class="panel-block">
        <div class="panel-title"><div><p class="eyebrow">Recentes</p><h2>Pedidos</h2></div></div>
        <div class="order-list">${data.recentOrders.map((order) => renderOrderCardEnhanced(order, true)).join("") || `<div class="empty-state">Sem pedidos ainda.</div>`}</div>
      </div>
      <div class="panel-block">
        <div class="panel-title"><div><p class="eyebrow">Cardapio</p><h2>Produtos ativos</h2></div></div>
        <div class="compact-list">
          ${state.products.filter((product) => product.active).slice(0, 8).map((product) => `<div class="table-row"><div><strong>${escapeHtml(product.name)}</strong><span>${escapeHtml(product.category)}</span></div><b>${money(product.priceCents)}</b></div>`).join("") || `<div class="empty-state">Nenhum produto ativo.</div>`}
        </div>
      </div>
      <div class="panel-block">
        <div class="panel-title"><div><p class="eyebrow">Log</p><h2>Atividade</h2></div></div>
        <div class="activity-list">
          ${data.activity.map((item) => `<div class="table-row"><div><strong>${escapeHtml(item.message)}</strong><span>${formatDate(item.createdAt)}</span></div></div>`).join("")}
        </div>
      </div>
    </div>
  `;
}

function renderAdminOrders(orders) {
  return `
    <div class="panel-block">
      <div class="panel-title">
        <div><p class="eyebrow">Pedidos</p><h2>Fila de producao</h2><p>Atualize o status e o cliente vera no historico.</p></div>
        <a class="ghost-button small" href="/api/admin/orders.csv" target="_blank" rel="noopener">Exportar CSV</a>
      </div>
      <div class="order-list">${orders.map((order) => renderOrderCardEnhanced(order, true)).join("") || `<div class="empty-state">Nenhum pedido recebido.</div>`}</div>
    </div>
  `;
}

function cartLeadWhatsAppUrl(lead) {
  const phone = String(lead.customerPhone || "").replace(/\D/g, "");
  if (!phone) return "";
  const lines = [
    `Oi, ${lead.customerName.split(" ")[0] || "tudo bem"}! Vi que voce deixou alguns itens na sacola da loja:`,
    ...(lead.items || []).map((item) => `- ${item.quantity}x ${item.name}`),
    `Total estimado: ${money(lead.totalCents)}`,
    "Posso te ajudar a finalizar?"
  ];
  const normalizedPhone = phone.startsWith("55") ? phone : `55${phone}`;
  return `https://wa.me/${normalizedPhone}?text=${encodeURIComponent(lines.join("\n"))}`;
}

function renderAdminCartLeads(cartLeads) {
  const abandoned = cartLeads.filter((lead) => lead.status === "abandonado").length;
  return `
    <div class="panel-block">
      <div class="panel-title">
        <div>
          <p class="eyebrow">Recuperacao</p>
          <h2>Carrinhos</h2>
          <p>${abandoned} abandonado(s) ha mais de 30 minutos. Use com cuidado para chamar clientes que ja criaram conta.</p>
        </div>
      </div>
      <div class="cart-lead-list">
        ${cartLeads
          .map((lead) => {
            const whatsUrl = cartLeadWhatsAppUrl(lead);
            return `
              <article class="cart-lead-card ${lead.status === "abandonado" ? "is-abandoned" : ""}">
                <div>
                  <div class="order-top">
                    <div>
                      <h3>${escapeHtml(lead.customerName)}</h3>
                      <p>${escapeHtml(lead.customerPhone || lead.customerEmail)} - ${lead.minutesSinceUpdate} min sem atualizar</p>
                    </div>
                    <span class="status-pill">${escapeHtml(lead.status)}</span>
                  </div>
                  <div class="cart-lead-items">
                    ${(lead.items || []).map((item) => `<span>${item.quantity}x ${escapeHtml(item.name)}</span>`).join("")}
                  </div>
                </div>
                <div class="cart-lead-side">
                  <strong>${money(lead.totalCents)}</strong>
                  ${lead.deliveryDistrict ? `<span>${escapeHtml(lead.deliveryDistrict)}</span>` : `<span>bairro nao informado</span>`}
                  ${whatsUrl ? `<a class="primary-button small" href="${whatsUrl}" target="_blank" rel="noopener">Chamar no WhatsApp</a>` : `<span class="muted">Sem telefone</span>`}
                </div>
              </article>`;
          })
          .join("") || `<div class="empty-state">Nenhum carrinho ativo ou abandonado.</div>`}
      </div>
    </div>
  `;
}

function renderAdminCustomers(customers) {
  return `
    <div class="panel-block">
      <div class="panel-title">
        <div><p class="eyebrow">Clientes</p><h2>Base de clientes</h2><p>Lista de cadastros, pedidos e total comprado.</p></div>
      </div>
      <div class="table-card">
        ${customers
          .map(
            (customer) => `
              <div class="table-row">
                <div>
                  <strong>${escapeHtml(customer.name)}</strong>
                  <span>${escapeHtml(customer.email)} · ${escapeHtml(customer.phone || "sem telefone")}</span>
                </div>
                <div><b>${customer.orders} pedidos</b><br><span>${money(customer.totalCents)} · ${Number(customer.loyaltyPoints) || 0} pontos</span></div>
              </div>`
          )
          .join("") || `<div class="empty-state">Sem clientes cadastrados.</div>`}
      </div>
    </div>
  `;
}

function renderAdminProducts() {
  const editing = state.products.find((product) => product.id === state.editProductId);
  const product = editing || {
    name: "",
    category: state.categories.find((category) => category !== "Todos") || "Produtos",
    description: "",
    priceCents: 0,
    image: imageOptions[0],
    tags: [],
    active: true,
    featured: false,
    orderType: "inherit"
  };

  return `
    <div class="admin-tools">
      <form class="panel-block" data-form="product">
        <div class="panel-title">
          <div>
            <p class="eyebrow">${editing ? "Editar" : "Novo"}</p>
            <h2>Produto</h2>
          </div>
          ${editing ? `<button class="ghost-button small" type="button" data-action="cancel-edit">Cancelar</button>` : ""}
        </div>
        <input type="hidden" name="id" value="${escapeHtml(product.id || "")}">
        <div class="form-grid">
          <label class="full">Nome<input name="name" value="${escapeHtml(product.name)}" required></label>
          <label>Categoria<input name="category" value="${escapeHtml(product.category)}" required></label>
          <label>Preco<input name="price" value="${((product.priceCents || 0) / 100).toFixed(2)}" required></label>
          <label>Imagem
            <input name="image" list="image-options" value="${escapeHtml(product.image || fallbackImageForCategory(product.category))}">
            <datalist id="image-options">
              ${imageOptions.map((image) => `<option value="${image}">${image.split("/").pop()}</option>`).join("")}
            </datalist>
          </label>
          <label>Tags<input name="tags" value="${escapeHtml((product.tags || []).join(", "))}"></label>
          <label>Tipo de venda
            <select name="orderType">
              <option value="inherit" ${product.orderType === "inherit" || !product.orderType ? "selected" : ""}>Segue o modo da loja</option>
              <option value="preorder" ${product.orderType === "preorder" ? "selected" : ""}>Sob encomenda</option>
              <option value="ready" ${product.orderType === "ready" ? "selected" : ""}>Pronta entrega</option>
            </select>
          </label>
          <label class="full">Descricao<textarea name="description" required>${escapeHtml(product.description)}</textarea></label>
          <label><span><input name="active" type="checkbox" ${product.active ? "checked" : ""}> Ativo</span></label>
          <label><span><input name="featured" type="checkbox" ${product.featured ? "checked" : ""}> Destaque</span></label>
        </div>
        <div class="inline-actions">
          <button class="primary-button" type="submit">${editing ? "Salvar produto" : "Cadastrar produto"}</button>
        </div>
      </form>

      <div class="panel-block">
        <div class="panel-title">
          <div><p class="eyebrow">Catalogo</p><h2>Produtos</h2></div>
        </div>
        <div class="table-card">
          ${state.products
            .map(
              (item) => `
                <div class="table-row">
                  <div>
                    <strong>${escapeHtml(item.name)}</strong>
                    <span>${escapeHtml(item.category)} - ${money(item.priceCents)} - ${item.active ? "ativo" : "inativo"} - ${escapeHtml(configuredProductOrderTypeLabel(item))}</span>
                  </div>
                  <div class="inline-actions" style="margin: 0;">
                    <button class="ghost-button small" type="button" data-action="edit-product" data-product-id="${item.id}">Editar</button>
                    <button class="text-button small" type="button" data-action="delete-product" data-product-id="${item.id}">Remover</button>
                  </div>
                </div>`
            )
            .join("")}
        </div>
      </div>
    </div>
  `;
}

function renderAdminSettings() {
  return `
    <form class="panel-block" data-form="settings">
      <div class="panel-title">
        <div><p class="eyebrow">Configuracoes</p><h2>Marca e operacao</h2><p>Estes dados aparecem na loja e no checkout.</p></div>
      </div>
      <div class="form-grid">
        <label>Nome da marca<input name="businessName" value="${escapeHtml(state.settings.businessName)}" required></label>
        <label>WhatsApp<input name="whatsapp" value="${escapeHtml(state.settings.whatsapp)}" required></label>
        <label class="full">Frase da marca<input name="tagline" value="${escapeHtml(state.settings.tagline)}" required></label>
        <label>Instagram<input name="instagram" value="${escapeHtml(state.settings.instagram)}"></label>
        <label>Facebook<input name="facebook" value="${escapeHtml(state.settings.facebook || "")}"></label>
        <label>Areas de entrega<input name="deliveryAreas" value="${escapeHtml(state.settings.deliveryAreas)}"></label>
        <label>Horario de pedidos<input name="orderWindow" value="${escapeHtml(state.settings.orderWindow)}"></label>
        <div class="operation-editor full">
          <div class="panel-title compact-title">
            <div>
              <p class="eyebrow">Modelo de vendas</p>
              <h2>Encomendas e pronta entrega</h2>
              <p>Troque o modo da loja sem perder produtos, pedidos ou clientes.</p>
            </div>
          </div>
          <div class="form-grid">
            <label class="full">Modo atual
              <select name="orderMode">
                <option value="preorder" ${orderMode() === "preorder" ? "selected" : ""}>Sob encomenda</option>
                <option value="ready" ${orderMode() === "ready" ? "selected" : ""}>Pronta entrega</option>
                <option value="hybrid" ${orderMode() === "hybrid" ? "selected" : ""}>Hibrido: encomenda e pronta entrega</option>
              </select>
            </label>
            <label>Prazo minimo em dias uteis<input name="productionLeadDays" type="number" min="0" max="30" value="${escapeHtml(state.settings.productionLeadDays ?? 2)}"></label>
            <label>Agenda aberta por quantos dias<input name="preorderMaxDays" type="number" min="1" max="180" value="${escapeHtml(state.settings.preorderMaxDays ?? 30)}"></label>
            <label>Limite de encomendas por dia<input name="dailyOrderLimit" type="number" min="1" max="500" value="${escapeHtml(state.settings.dailyOrderLimit ?? 20)}"></label>
            <label class="operation-toggle"><span><input name="acceptPreordersWhenClosed" type="checkbox" ${state.settings.acceptPreordersWhenClosed ? "checked" : ""}> Receber encomendas fora do horario</span></label>
            <label class="full">Aviso para o cliente<textarea name="preorderNotice">${escapeHtml(state.settings.preorderNotice || "")}</textarea></label>
          </div>
        </div>
        <div class="loyalty-editor full">
          <div class="panel-title compact-title">
            <div>
              <p class="eyebrow">Programa de fidelidade</p>
              <h2>Programa de pontos</h2>
              <p>Defina como os clientes acumulam pontos e transformam o saldo em desconto.</p>
            </div>
          </div>
          <div class="form-grid">
            <label class="operation-toggle full"><span><input name="loyaltyEnabled" type="checkbox" ${loyaltyRules().enabled ? "checked" : ""}> Programa de pontos ativo</span></label>
            <label>Ganhar 1 ponto a cada R$<input name="loyaltyEarnEvery" value="${moneyInput(loyaltyRules().earnEveryCents)}"></label>
            <label>Valor de cada ponto em R$<input name="loyaltyPointValue" value="${moneyInput(loyaltyRules().pointValueCents)}"></label>
            <label>Saldo mínimo para resgate<input name="loyaltyMinimumRedemption" type="number" min="1" max="1000000" value="${loyaltyRules().minimumRedemptionPoints}"></label>
            <label>Limite do desconto no pedido (%)<input name="loyaltyMaxRedemptionPercent" type="number" min="1" max="100" value="${loyaltyRules().maxRedemptionPercent}"></label>
          </div>
        </div>
        <div class="schedule-card">
          <strong>Aberto automático</strong>
          <span>${escapeHtml(state.settings.businessHoursLabel || "Segunda a sexta, 09:00 as 16:30")}</span>
        </div>
        <div class="maintenance-tool ${isMaintenanceMode() ? "is-active" : ""}">
          <label><span><input name="maintenanceMode" type="checkbox" ${isMaintenanceMode() ? "checked" : ""}> Modo manutenção</span></label>
          <p>${isMaintenanceMode() ? "Pedidos pausados até a manutenção ser desligada." : "Ative para pausar pedidos durante ajustes no site."}</p>
        </div>
        <label>Pedido minimo<input name="minimumOrder" value="${(state.settings.minimumOrderCents / 100).toFixed(2)}"></label>
        <label>Taxa de entrega<input name="deliveryFee" value="${(state.settings.deliveryFeeCents / 100).toFixed(2)}"></label>
        <label>Endereco retirada<input name="pickupAddress" value="${escapeHtml(state.settings.pickupAddress || "")}"></label>
        <label>Nome no mapa<input name="locationLabel" value="${escapeHtml(state.settings.location?.label || state.settings.businessName || "Boox Delivery")}"></label>
        <label>Latitude<input name="locationLatitude" value="${escapeHtml(state.settings.location?.latitude ?? "")}"></label>
        <label>Longitude<input name="locationLongitude" value="${escapeHtml(state.settings.location?.longitude ?? "")}"></label>
        <label class="full">Mensagem de manutenção<textarea name="maintenanceMessage">${escapeHtml(state.settings.maintenanceMessage || "")}</textarea></label>
        <label class="full">Mensagem quando fechado<textarea name="closedMessage">${escapeHtml(state.settings.closedMessage || "")}</textarea></label>
        <label class="full">Aviso interno<textarea name="adminNotice">${escapeHtml(state.settings.adminNotice || "")}</textarea></label>
      </div>
      <div class="delivery-fee-editor">
        <div class="panel-title compact-title">
          <div>
            <p class="eyebrow">Frete por bairro</p>
            <h2>Tabela de entrega</h2>
            <p>Edite os bairros atendidos e o valor cobrado em cada um.</p>
          </div>
        </div>
        <div class="district-fee-grid">
          ${deliveryFeeRows()
            .map(
              ([district, fee], index) => `
                <div class="district-fee-row" data-delivery-fee-row>
                  <label>Bairro<input name="deliveryDistrictName_${index}" value="${escapeHtml(district)}" placeholder="Ex: Centro"></label>
                  <label>Frete<input name="deliveryDistrictFee_${index}" value="${fee === "" ? "" : moneyInput(fee)}" placeholder="Ex: 6,00"></label>
                </div>`
            )
            .join("")}
        </div>
      </div>
      <div class="coupon-editor">
        <div class="panel-title compact-title">
          <div>
            <p class="eyebrow">Cupons</p>
            <h2>Descontos</h2>
            <p>Crie cupons para campanhas e clientes recorrentes.</p>
          </div>
        </div>
        <div class="coupon-grid">
          ${couponRows()
            .map((coupon, index) => {
              const current = coupon || { code: "", type: "percent", value: "", valueCents: "", minSubtotalCents: "", active: true };
              return `
                <div class="coupon-row" data-coupon-row>
                  <label>Codigo<input name="couponCode_${index}" value="${escapeHtml(current.code || "")}" placeholder="CUPOM10"></label>
                  <label>Tipo
                    <select name="couponType_${index}">
                      <option value="percent" ${current.type !== "fixed" ? "selected" : ""}>%</option>
                      <option value="fixed" ${current.type === "fixed" ? "selected" : ""}>R$</option>
                    </select>
                  </label>
                  <label>Valor<input name="couponValue_${index}" value="${current.type === "fixed" ? (current.valueCents ? moneyInput(current.valueCents) : "") : escapeHtml(current.value || "")}" placeholder="10"></label>
                  <label>Minimo<input name="couponMin_${index}" value="${current.minSubtotalCents ? moneyInput(current.minSubtotalCents) : ""}" placeholder="30,00"></label>
                  <label class="coupon-active"><span><input name="couponActive_${index}" type="checkbox" ${current.active !== false ? "checked" : ""}> Ativo</span></label>
                </div>`;
            })
            .join("")}
        </div>
      </div>
      <div class="inline-actions">
        <button class="primary-button" type="submit">Salvar configuracoes</button>
      </div>
    </form>

    <form class="panel-block" data-form="security">
      <div class="panel-title">
        <div>
          <p class="eyebrow">Seguranca</p>
          <h2>Codigo interno da equipe</h2>
          <p>Troque o codigo usado junto com email e senha para entrar no painel.</p>
        </div>
      </div>
      <div class="form-grid">
        <label class="full">Novo codigo<input name="adminAccessCode" type="password" autocomplete="new-password" minlength="12" required></label>
        <label class="full">Confirmar codigo<input name="confirmAdminAccessCode" type="password" autocomplete="new-password" minlength="12" required></label>
      </div>
      <div class="inline-actions">
        <button class="primary-button dark" type="submit">Atualizar codigo</button>
      </div>
    </form>
  `;
}

function renderCart() {
  const items = cartItems();
  const itemCount = state.cart.reduce((sum, item) => sum + item.quantity, 0);
  const district = selectedDeliveryDistrict();
  const totals = cartTotals({ fulfillment: "delivery", deliveryDistrict: district });
  const canCheckout = canPlaceCartOrder();
  const requiresPreorder = cartRequiresPreorder();
  const suggestions = cartSuggestions();
  cartContent.innerHTML = items.length
    ? `
      ${items
        .map(
          ({ product, quantity }) => `
            <article class="cart-item">
              <img ${productImageAttrs(product)} alt="${escapeHtml(product.name)}">
              <div>
                <h3>${escapeHtml(product.name)}</h3>
                <p class="muted">${money(product.priceCents)} cada</p>
                <p class="cart-order-type">${escapeHtml(productOrderTypeLabel(product))}</p>
                <div class="order-top" style="margin-top: 8px;">
                  <div class="quantity">
                    <button type="button" data-action="cart-dec" data-product-id="${product.id}">-</button>
                    <strong>${quantity}</strong>
                    <button type="button" data-action="cart-inc" data-product-id="${product.id}">+</button>
                  </div>
                  <button class="text-button small" type="button" data-action="cart-remove" data-product-id="${product.id}">Remover</button>
                </div>
              </div>
            </article>`
        )
        .join("")}
      <div class="cart-summary">
        <div class="cart-total"><span>Subtotal · ${itemCount} ${itemCount === 1 ? "item" : "itens"}</span><strong>${money(totals.subtotal)}</strong></div>
        <div class="cart-total"><span>${district ? `Frete estimado - ${escapeHtml(district)}` : "Frete por bairro"}</span><strong>${district ? money(totals.delivery) : "No checkout"}</strong></div>
        ${
          totals.coupon.couponCode
            ? `<div class="cart-coupon-status"><span><strong>${escapeHtml(totals.coupon.couponCode)}</strong>${escapeHtml(totals.coupon.message)}</span><b>${totals.discount ? `-${money(totals.discount)}` : money(0)}</b></div>`
            : ""
        }
        <div class="cart-total"><span>Total</span><strong>${money(totals.total)}</strong></div>
        ${requiresPreorder ? `<p class="preorder-cart-hint">Data e periodo serao escolhidos no checkout.</p>` : ""}
        ${!canCheckout ? `<p class="muted">${escapeHtml(unavailableMessage())}</p>` : ""}
        <button class="primary-button" type="button" data-action="checkout" ${canCheckout ? "" : "disabled"}>${canCheckout ? "Continuar para entrega e pagamento" : storeStatusLabel()}</button>
        ${canCheckout ? `<p class="cart-reassurance">Você revisa entrega, data e pagamento antes de confirmar.</p>` : ""}
        <button class="text-button" type="button" data-action="clear-cart">Limpar carrinho</button>
      </div>
      ${suggestions.length ? `
        <section class="cart-suggestions" aria-label="Complete seu pedido">
          <div><p class="eyebrow">Complete seu pedido</p><h3>${escapeHtml(cartSuggestionHeading())}</h3></div>
          ${suggestions.map((product) => `
            <button type="button" data-action="add-to-cart" data-product-id="${product.id}">
              <img ${productImageAttrs(product)} alt="" loading="lazy">
              <span><strong>${escapeHtml(product.name)}</strong><small>${money(product.priceCents)}</small></span>
              <b>+ Adicionar</b>
            </button>`).join("")}
        </section>` : ""}
    `
    : `<div class="empty-state">Seu carrinho esta vazio.</div>`;
}

function cartSuggestionHeading() {
  const cartText = normalizeText(cartItems().map(({ product }) => `${product.name} ${product.category}`).join(" "));
  if (/(suco|sucha)/.test(cartText)) return "Que tal acrescentar um acompanhamento?";
  if (/(doce|bolo|pao|picole)/.test(cartText)) return "Uma bebida deixa a escolha completa";
  return "Complete a refeição com algo leve";
}

function cartSuggestions() {
  const ids = new Set(state.cart.map((item) => item.productId));
  const cartText = normalizeText(cartItems().map(({ product }) => `${product.name} ${product.category}`).join(" "));
  const preferredTerms = cartText.includes("suco") ? ["paes", "doce", "brioche"] : ["suco", "sucha"];
  return state.products
    .filter((product) => product.active && !ids.has(product.id) && canOrderProduct(product))
    .sort((a, b) => {
      const aText = normalizeText(`${a.name} ${a.category}`);
      const bText = normalizeText(`${b.name} ${b.category}`);
      const aScore = preferredTerms.some((term) => aText.includes(term)) ? 1 : 0;
      const bScore = preferredTerms.some((term) => bText.includes(term)) ? 1 : 0;
      return bScore - aScore || Number(b.featured) - Number(a.featured) || a.priceCents - b.priceCents;
    })
    .slice(0, 2);
}

function cartItems() {
  return state.cart
    .map((item) => ({ product: state.products.find((product) => product.id === item.productId), quantity: item.quantity }))
    .filter((item) => item.product);
}

function cartTotals(options = {}) {
  const subtotal = cartItems().reduce((sum, item) => sum + item.product.priceCents * item.quantity, 0);
  const fulfillment = options.fulfillment || selectedFulfillment();
  const deliveryDistrict = options.deliveryDistrict || selectedDeliveryDistrict();
  const delivery = fulfillment === "pickup" ? 0 : deliveryFeeForDistrict(deliveryDistrict);
  const coupon = couponDiscount(options.couponCode ?? state.checkout.couponCode, subtotal);
  const loyalty = loyaltyPreview(
    Math.max(0, subtotal - coupon.discountCents),
    options.useLoyaltyPoints ?? state.checkout.useLoyaltyPoints
  );
  const loyaltyDiscount = loyalty.discountCents;
  const pointsToEarn = loyaltyPointsForPurchase(Math.max(0, subtotal - coupon.discountCents - loyaltyDiscount));
  return {
    subtotal,
    delivery,
    discount: coupon.discountCents,
    coupon,
    loyalty,
    loyaltyDiscount,
    pointsToEarn,
    total: subtotal + delivery - coupon.discountCents - loyaltyDiscount
  };
}

function updateCheckoutTotals(form) {
  const fulfillment = form.elements.fulfillment?.value || "delivery";
  const deliveryDistrict = form.elements.deliveryDistrict?.value || selectedDeliveryDistrict();
  const couponCode = form.elements.couponCode?.value || "";
  let useLoyaltyPoints = Boolean(form.elements.useLoyaltyPoints?.checked);
  const paymentMethod = form.elements.paymentMethod?.value || "mercado_pago";
  state.checkout.fulfillment = fulfillment;
  state.checkout.deliveryDistrict = deliveryDistrict;
  state.checkout.couponCode = couponCode;
  state.checkout.useLoyaltyPoints = useLoyaltyPoints;
  state.checkout.paymentMethod = paymentMethod;
  state.checkout.requestedDate = form.elements.requestedDate?.value || state.checkout.requestedDate || "";
  state.checkout.requestedPeriod = form.elements.requestedPeriod?.value || state.checkout.requestedPeriod || "afternoon";
  let totals = cartTotals({ fulfillment, deliveryDistrict, couponCode, useLoyaltyPoints });
  if (useLoyaltyPoints && !totals.loyalty.canRedeem) {
    useLoyaltyPoints = false;
    state.checkout.useLoyaltyPoints = false;
    if (form.elements.useLoyaltyPoints) form.elements.useLoyaltyPoints.checked = false;
    totals = cartTotals({ fulfillment, deliveryDistrict, couponCode, useLoyaltyPoints: false });
  }
  const deliveryLabel = fulfillment === "pickup" ? "Retirada" : `Frete - ${deliveryDistrict || "bairro"}`;
  form.querySelector("[data-checkout-subtotal]").textContent = money(totals.subtotal);
  form.querySelector("[data-checkout-delivery-label]").textContent = deliveryLabel;
  form.querySelector("[data-checkout-delivery]").textContent = money(totals.delivery);
  form.querySelector("[data-checkout-discount]").textContent = totals.discount ? `-${money(totals.discount)}` : money(0);
  form.querySelector("[data-checkout-coupon-message]").textContent = totals.coupon.message;
  const loyaltyRow = form.querySelector("[data-checkout-loyalty-row]");
  if (loyaltyRow) loyaltyRow.hidden = !totals.loyaltyDiscount;
  const loyaltyDiscount = form.querySelector("[data-checkout-loyalty-discount]");
  if (loyaltyDiscount) loyaltyDiscount.textContent = totals.loyaltyDiscount ? `-${money(totals.loyaltyDiscount)}` : money(0);
  const loyaltyEarn = form.querySelector("[data-loyalty-earn]");
  if (loyaltyEarn) loyaltyEarn.textContent = `Este pedido rende ${totals.pointsToEarn} ponto(s) quando for entregue.`;
  form.querySelector("[data-checkout-total]").textContent = money(totals.total);
  form.querySelector("[data-checkout-button]").textContent = checkoutButtonText(paymentMethod, totals.total);
  const hint = form.querySelector("[data-payment-hint]");
  if (hint) hint.textContent = checkoutPaymentHint(paymentMethod);
  const changeWrapper = form.querySelector("[data-change-wrapper]");
  if (changeWrapper) changeWrapper.hidden = paymentMethod !== "dinheiro";
  renderCart();
}

function addToCart(productId) {
  const product = state.products.find((item) => item.id === productId);
  if (!product || !product.active) return;
  if (!canOrderProduct(product)) {
    toast(unavailableMessage());
    return;
  }
  const item = state.cart.find((entry) => entry.productId === productId);
  if (item) {
    item.quantity += 1;
  } else {
    state.cart.push({ productId, quantity: 1 });
  }
  saveCart();
  renderCart();
  updateTopbar();
  if (state.route === "store") updateMenuResults();
  toast(`${product.name} entrou no carrinho.`);
  trackEvent("add_to_cart", { productId: product.id, name: product.name, valueCents: product.priceCents });
}

function reorder(orderId) {
  trackEvent("reorder", { orderId });
  const order = state.customerOrders.find((entry) => entry.id === orderId);
  if (!order) return;
  const products = (order.items || [])
    .map((item) => state.products.find((entry) => entry.id === item.productId && entry.active))
    .filter(Boolean);
  if (!products.length || products.some((product) => !canOrderProduct(product))) {
    toast(unavailableMessage());
    return;
  }
  for (const item of order.items || []) {
    const product = state.products.find((entry) => entry.id === item.productId && entry.active);
    if (!product) continue;
    const existing = state.cart.find((entry) => entry.productId === product.id);
    if (existing) existing.quantity += item.quantity;
    else state.cart.push({ productId: product.id, quantity: item.quantity });
  }
  saveCart();
  render();
  openCart();
  toast(`Pedido ${order.number} voltou para o carrinho.`);
}

function changeCart(productId, delta) {
  const item = state.cart.find((entry) => entry.productId === productId);
  if (!item) return;
  item.quantity += delta;
  if (item.quantity <= 0) state.cart = state.cart.filter((entry) => entry.productId !== productId);
  saveCart();
  render();
}

function openCart() {
  cartDrawer.classList.add("is-open");
  cartDrawer.setAttribute("aria-hidden", "false");
}

function closeCart() {
  cartDrawer.classList.remove("is-open");
  cartDrawer.setAttribute("aria-hidden", "true");
}

function loginFormHtml(buttonText = "Entrar", options = {}) {
  return `
    <form data-form="login">
      <div class="form-grid">
        <label class="full">Email<input name="email" type="email" autocomplete="email" required></label>
        <label class="full">Senha<input name="password" type="password" autocomplete="current-password" required></label>
        ${
          options.admin
            ? `<label class="full">Código da equipe<input name="adminAccessCode" type="password" autocomplete="one-time-code" required></label>`
            : ""
        }
      </div>
      <div class="inline-actions">
        <button class="primary-button" type="submit">${buttonText}</button>
        ${options.admin ? "" : `<button class="ghost-button" type="button" data-action="open-register">Criar conta</button>`}
      </div>
    </form>
  `;
}

function registerFormHtml() {
  return `
    <form data-form="register">
      <div class="form-grid">
        <label class="full">Nome<input name="name" autocomplete="name" required></label>
        <label class="full">Email<input name="email" type="email" autocomplete="email" required></label>
        <label>Telefone<input name="phone" autocomplete="tel" required></label>
        <label>Senha<input name="password" type="password" autocomplete="new-password" required minlength="6"></label>
      </div>
      <div class="inline-actions">
        <button class="primary-button" type="submit">Criar conta</button>
        <button class="ghost-button" type="button" data-action="open-login">Ja tenho conta</button>
      </div>
    </form>
  `;
}

function showAuthModal(mode = "login") {
  modalRoot.innerHTML = `
    <div class="modal-backdrop" data-action="close-modal">
      <div class="modal" role="dialog" aria-modal="true" aria-label="${mode === "login" ? "Entrar" : "Criar conta"}">
        <div class="modal-head">
          <div>
            <p class="eyebrow">${mode === "login" ? "Acesso" : "Cadastro"}</p>
            <h2>${mode === "login" ? "Entrar na plataforma" : "Criar conta de cliente"}</h2>
          </div>
          <button class="icon-button" type="button" data-action="close-modal" aria-label="Fechar">x</button>
        </div>
        <div class="modal-body">
          ${mode === "login" ? loginFormHtml() : registerFormHtml()}
        </div>
      </div>
    </div>
  `;
}

function closeModal() {
  modalRoot.innerHTML = "";
}

function formObject(form) {
  return Object.fromEntries(new FormData(form).entries());
}

async function submitLogin(form) {
  const payload = formObject(form);
  const data = await api("/api/auth/login", { method: "POST", body: JSON.stringify(payload) });
  state.me = data.user;
  state.checkout.useLoyaltyPoints = false;
  closeModal();
  if (state.cart.length) queueCartLeadSync(true);
  toast(`Bem-vindo, ${state.me.name.split(" ")[0]}.`);
  render();
}

async function submitRegister(form) {
  const payload = formObject(form);
  const data = await api("/api/auth/register", { method: "POST", body: JSON.stringify(payload) });
  state.me = data.user;
  state.checkout.useLoyaltyPoints = false;
  closeModal();
  if (state.cart.length) queueCartLeadSync(true);
  toast("Conta criada com sucesso.");
  render();
}

async function logout() {
  await api("/api/auth/logout", { method: "POST", body: "{}" });
  clearTimeout(cartLeadSyncTimer);
  state.me = null;
  state.checkout.useLoyaltyPoints = false;
  state.adminData = {};
  toast("Voce saiu da conta.");
  render();
}

async function submitProfile(form) {
  const data = formObject(form);
  const payload = {
    name: data.name,
    phone: data.phone,
    address: {
      street: data.street,
      number: data.number,
      district: data.district,
      city: data.city,
      reference: data.reference
    }
  };
  const response = await api("/api/customer/profile", { method: "PUT", body: JSON.stringify(payload) });
  state.me = response.user;
  toast("Perfil atualizado.");
  render();
}

async function submitOrder(form) {
  if (!state.me) {
    showAuthModal("login");
    return;
  }
  if (!canPlaceCartOrder()) {
    toast(unavailableMessage());
    return;
  }
  const data = formObject(form);
  const submitButton = form.querySelector("[data-checkout-button]");
  const originalButtonText = submitButton?.textContent || "";
  if (submitButton) {
    submitButton.disabled = true;
    submitButton.textContent = data.paymentMethod === "mercado_pago" ? "Gerando pagamento..." : "Enviando pedido...";
  }
  const address = { ...(state.me.address || {}), district: data.deliveryDistrict || state.me.address?.district || "" };
  const payload = {
    acquisition: state.acquisition,
    fulfillment: data.fulfillment,
    paymentMethod: data.paymentMethod,
    changeFor: data.changeFor,
    couponCode: data.couponCode,
    useLoyaltyPoints: Boolean(form.elements.useLoyaltyPoints?.checked),
    requestedDate: data.requestedDate,
    requestedPeriod: data.requestedPeriod,
    deliveryDistrict: data.deliveryDistrict,
    notes: data.notes,
    address,
    items: state.cart.map((item) => ({ productId: item.productId, quantity: item.quantity }))
  };
  try {
    trackEvent("begin_checkout", { valueCents: cartTotals().total, itemCount: state.cart.length });
    const response = await api("/api/customer/orders", { method: "POST", body: JSON.stringify(payload) });
    trackEvent("purchase", { orderId: response.order.id, valueCents: response.order.totalCents, source: state.acquisition.source });
    state.cart = [];
    state.checkout.useLoyaltyPoints = false;
    saveCart();
    await refreshBootstrap();
    await refreshMe();
    if (response.payment?.checkoutUrl) {
      toast(`Pedido ${response.order.number} criado. Abrindo Mercado Pago.`);
      window.location.href = response.payment.checkoutUrl;
      return;
    }
    toast(`Pedido ${response.order.number} recebido.`);
    render();
  } catch (error) {
    if (submitButton) {
      submitButton.disabled = false;
      submitButton.textContent = originalButtonText;
    }
    throw error;
  }
}

async function submitProduct(form) {
  const data = formObject(form);
  const payload = {
    ...data,
    active: form.elements.active.checked,
    featured: form.elements.featured.checked
  };
  const id = data.id;
  if (id) {
    await api(`/api/admin/products/${id}`, { method: "PUT", body: JSON.stringify(payload) });
    toast("Produto atualizado.");
  } else {
    await api("/api/admin/products", { method: "POST", body: JSON.stringify(payload) });
    toast("Produto cadastrado.");
  }
  state.editProductId = null;
  state.adminData = {};
  await refreshBootstrap();
  render();
}

function collectDeliveryFees(form) {
  const fees = {};
  form.querySelectorAll("[data-delivery-fee-row]").forEach((row) => {
    const district = row.querySelector('input[name^="deliveryDistrictName_"]')?.value.trim();
    const fee = row.querySelector('input[name^="deliveryDistrictFee_"]')?.value.trim();
    if (district && fee) {
      fees[district] = moneyInputToCents(fee);
    }
  });
  return fees;
}

function collectCoupons(form) {
  const coupons = [];
  form.querySelectorAll("[data-coupon-row]").forEach((row) => {
    const code = normalizeCouponCode(row.querySelector('input[name^="couponCode_"]')?.value);
    if (!code) return;
    const type = row.querySelector('select[name^="couponType_"]')?.value === "fixed" ? "fixed" : "percent";
    const valueInput = row.querySelector('input[name^="couponValue_"]')?.value || "";
    const minInput = row.querySelector('input[name^="couponMin_"]')?.value || "";
    coupons.push({
      code,
      type,
      value: type === "percent" ? Number(String(valueInput).replace(",", ".")) || 0 : 0,
      valueCents: type === "fixed" ? moneyInputToCents(valueInput) : 0,
      minSubtotalCents: moneyInputToCents(minInput),
      active: row.querySelector('input[name^="couponActive_"]')?.checked !== false
    });
  });
  return coupons;
}

async function submitSettings(form) {
  const payload = formObject(form);
  payload.openMode = "schedule";
  payload.maintenanceMode = form.elements.maintenanceMode.checked;
  payload.acceptPreordersWhenClosed = form.elements.acceptPreordersWhenClosed.checked;
  payload.loyaltyEnabled = form.elements.loyaltyEnabled.checked;
  payload.deliveryFeesByDistrict = collectDeliveryFees(form);
  payload.coupons = collectCoupons(form);
  const data = await api("/api/admin/settings", { method: "PUT", body: JSON.stringify(payload) });
  state.settings = data.settings;
  state.adminData = {};
  toast("Configuracoes salvas.");
  render();
}

async function submitSecurity(form) {
  const payload = formObject(form);
  await api("/api/admin/security", { method: "PUT", body: JSON.stringify(payload) });
  form.reset();
  state.adminData = {};
  toast("Codigo da equipe atualizado.");
}

async function deleteProduct(productId) {
  const product = state.products.find((item) => item.id === productId);
  if (!product || !confirm(`Remover ${product.name}?`)) return;
  await api(`/api/admin/products/${productId}`, { method: "DELETE", body: "{}" });
  state.adminData = {};
  await refreshBootstrap();
  toast("Produto removido.");
  render();
}

async function updateOrderStatus(orderId, status) {
  await api(`/api/admin/orders/${orderId}`, { method: "PATCH", body: JSON.stringify({ status }) });
  state.adminData.orders = null;
  state.adminData.production = null;
  state.adminData.dashboard = null;
  state.adminData.customers = null;
  toast("Status atualizado.");
  render();
}

function whatsappCartMessage() {
  const items = cartItems();
  if (!items.length) return "";
  const orderForm = document.querySelector('[data-form="order"]');
  const formValue = (name) => String(orderForm?.elements?.[name]?.value || "").trim();
  const fulfillment = formValue("fulfillment") || selectedFulfillment();
  const district = fulfillment === "delivery" ? formValue("deliveryDistrict") || selectedDeliveryDistrict() : "";
  const couponCode = formValue("couponCode") || state.checkout.couponCode || "";
  const paymentMethod = formValue("paymentMethod");
  const paymentLabel = paymentOptions().find((option) => option.value === paymentMethod)?.label || "A escolher";
  const changeForCents = paymentMethod === "dinheiro" ? moneyInputToCents(formValue("changeFor")) : 0;
  const requestedDate = formValue("requestedDate") || state.checkout.requestedDate || "";
  const requestedPeriod = formValue("requestedPeriod") || state.checkout.requestedPeriod || "";
  const notes = formValue("notes");
  const requiresPreorder = cartRequiresPreorder();
  const totals = cartTotals({ fulfillment, deliveryDistrict: district, couponCode, useLoyaltyPoints: false });
  const customer = state.me || {};
  const address = customer.address || {};
  const streetAddress = [address.street, address.number].filter(Boolean).join(", ");
  const lines = [
    "Olá! Gostaria de confirmar este pedido.",
    "",
    "*CLIENTE*",
    `Nome: ${customer.name || "A informar"}`,
    `Telefone: ${customer.phone || "A informar"}`,
    "",
    "*ITENS*",
    ...items.map(
      ({ product, quantity }, index) =>
        `${index + 1}. ${quantity}x ${product.name} - ${money(product.priceCents * quantity)} (${productOrderTypeLabel(product)})`
    ),
    `Subtotal: ${money(totals.subtotal)}`,
    "",
    fulfillment === "pickup" ? "*RETIRADA*" : "*ENTREGA*",
    fulfillment === "pickup" ? `Local: ${state.settings.pickupAddress || "A combinar"}` : `Bairro: ${district || "A informar"}`,
    ...(fulfillment === "delivery"
      ? [
          `Endereço: ${streetAddress || "A informar"}`,
          ...(address.city ? [`Cidade: ${address.city}`] : []),
          ...(address.reference ? [`Referência: ${address.reference}`] : []),
          `Frete: ${money(totals.delivery)}`
        ]
      : []),
    ...(requiresPreorder
      ? [
          "",
          "*AGENDAMENTO*",
          `Data desejada: ${formatDateKey(requestedDate) || "A combinar"}`,
          `Período: ${requestedPeriodLabel(requestedPeriod) || "A combinar"}`
        ]
      : []),
    "",
    "*PAGAMENTO*",
    `Forma: ${paymentLabel}`,
    ...(changeForCents ? [`Troco para: ${money(changeForCents)}`] : []),
    ...(couponCode ? [`Cupom: ${couponCode.toUpperCase()}`] : []),
    ...(totals.discount ? [`Desconto: -${money(totals.discount)}`] : []),
    "",
    `*TOTAL ESTIMADO: ${money(totals.total)}*`,
    ...(notes ? ["", `Observações: ${notes}`] : []),
    "",
    "Pedido montado pela Boox Delivery"
  ];
  return lines.join("\n");
}

function whatsappCart() {
  if (state.checkout.useLoyaltyPoints) {
    toast("Para usar seus pontos com segurança, finalize o pedido pelo site.");
    return;
  }
  const message = whatsappCartMessage();
  if (!message) return;
  const url = `https://wa.me/${state.settings.whatsapp}?text=${encodeURIComponent(message)}`;
  window.open(url, "_blank", "noopener,noreferrer");
  trackEvent("whatsapp_checkout", { valueCents: cartTotals().total, itemCount: state.cart.length });
}

function toast(message) {
  const node = document.createElement("div");
  node.className = "toast";
  node.textContent = message;
  toastRoot.appendChild(node);
  setTimeout(() => node.remove(), 3200);
}

document.addEventListener("error", (event) => {
  const image = event.target;
  if (!(image instanceof HTMLImageElement)) return;
  const fallback = image.dataset.fallbackSrc;
  if (!fallback) return;
  const current = image.getAttribute("src");
  if (current === fallback) return;
  image.src = fallback;
}, true);

document.addEventListener("click", async (event) => {
  const routeButton = event.target.closest("[data-route]");
  if (routeButton) {
    setRoute(routeButton.dataset.route);
    return;
  }

  const categoryButton = event.target.closest("[data-category]");
  if (categoryButton) {
    state.category = categoryButton.dataset.category;
    state.menuMoment = "all";
    trackEvent("menu_category_select", { category: state.category });
    render();
    return;
  }

  const menuMomentButton = event.target.closest("[data-menu-moment]");
  if (menuMomentButton) {
    state.menuMoment = menuMomentButton.dataset.menuMoment || "all";
    state.category = "Todos";
    state.menuSearch = "";
    trackEvent("menu_moment_select", { moment: state.menuMoment });
    render();
    return;
  }

  const adminTabButton = event.target.closest("[data-admin-tab]");
  if (adminTabButton) {
    setAdminTab(adminTabButton.dataset.adminTab);
    return;
  }

  const actionButton = event.target.closest("[data-action]");
  if (!actionButton) return;
  const action = actionButton.dataset.action;
  const productId = actionButton.dataset.productId;

  try {
    if (action === "open-assistant") openAssistant();
    if (action === "close-assistant") closeAssistant();
    if (action === "assistant-prompt") await sendAssistantMessage(actionButton.dataset.prompt);
    if (action === "assistant-add-product") {
      addToCart(productId);
      trackEvent("assistant_add_to_cart", { productId });
      renderAssistant();
    }
    if (action === "open-cart") openCart();
    if (action === "close-cart") closeCart();
    if (action === "scroll-products") document.querySelector("#cardapio")?.scrollIntoView({ behavior: "smooth" });
    if (action === "clear-menu-filters") {
      state.category = "Todos";
      state.menuMoment = "all";
      state.menuSearch = "";
      render();
    }
    if (action === "show-collection") showProductCollection(actionButton.dataset.collection);
    if (action === "add-to-cart") addToCart(productId);
    if (action === "cart-inc") changeCart(productId, 1);
    if (action === "cart-dec") changeCart(productId, -1);
    if (action === "cart-remove") {
      state.cart = state.cart.filter((item) => item.productId !== productId);
      saveCart();
      render();
    }
    if (action === "reorder") reorder(actionButton.dataset.orderId);
    if (action === "clear-cart") {
      state.cart = [];
      saveCart();
      render();
    }
    if (action === "checkout") {
      closeCart();
      setRoute("customer");
    }
    if (action === "use-coupon") {
      state.checkout.couponCode = actionButton.dataset.couponCode || "";
      toast(`Cupom ${state.checkout.couponCode} aplicado no checkout.`);
      if (state.cart.length) setRoute("customer");
    }
    if (action === "whatsapp-cart") whatsappCart();
    if (action === "open-login") showAuthModal("login");
    if (action === "open-register") showAuthModal("register");
    if (action === "close-modal" && (event.target === actionButton || actionButton.classList.contains("icon-button"))) closeModal();
    if (action === "logout") await logout();
    if (action === "edit-product") {
      state.editProductId = productId;
      render();
    }
    if (action === "cancel-edit") {
      state.editProductId = null;
      render();
    }
    if (action === "delete-product") await deleteProduct(productId);
  } catch (error) {
    toast(error.message);
  }
});

document.addEventListener("change", async (event) => {
  const target = event.target;
  const orderForm = target.closest('[data-form="order"]');
  if (
    orderForm &&
    ["deliveryDistrict", "fulfillment", "paymentMethod", "requestedDate", "requestedPeriod", "useLoyaltyPoints"].includes(target.name)
  ) {
    updateCheckoutTotals(orderForm);
    return;
  }
  if (target.matches('[data-action="order-status"]')) {
    if (!isAdmin()) {
      toast("Somente a equipe pode atualizar o status.");
      render();
      return;
    }
    try {
      await updateOrderStatus(target.dataset.orderId, target.value);
    } catch (error) {
      toast(error.message);
    }
    return;
  }
  if (target.matches('[data-action="production-date"]')) {
    state.productionDate = target.value;
    render();
  }
});

document.addEventListener("input", (event) => {
  const target = event.target;
  if (target === assistantInput) {
    target.style.height = "auto";
    target.style.height = `${Math.min(target.scrollHeight, 104)}px`;
    return;
  }
  if (target.name === "menuSearch") {
    state.menuSearch = target.value;
    updateMenuResults();
    return;
  }
  const orderForm = target.closest('[data-form="order"]');
  if (orderForm && target.name === "couponCode") {
    updateCheckoutTotals(orderForm);
  }
});

document.addEventListener("submit", async (event) => {
  const form = event.target;
  const type = form.dataset.form;
  if (!type) return;
  event.preventDefault();
  try {
    if (type === "assistant") await sendAssistantMessage(form.elements.message.value);
    if (type === "login") await submitLogin(form);
    if (type === "register") await submitRegister(form);
    if (type === "profile") await submitProfile(form);
    if (type === "order") await submitOrder(form);
    if (type === "product") await submitProduct(form);
    if (type === "settings") await submitSettings(form);
    if (type === "security") await submitSecurity(form);
  } catch (error) {
    toast(error.message);
  }
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && state.assistantOpen) {
    closeAssistant();
    return;
  }
  if (event.target === assistantInput && event.key === "Enter" && !event.shiftKey) {
    event.preventDefault();
    assistantForm?.requestSubmit();
  }
});

window.addEventListener("hashchange", () => {
  const route = location.hash.replace("#", "") || "store";
  if (route !== state.route) {
    state.route = route;
    render();
  }
});

init().catch((error) => {
  app.innerHTML = `<section class="page-wrap"><div class="empty-state">${escapeHtml(error.message)}</div></section>`;
});
