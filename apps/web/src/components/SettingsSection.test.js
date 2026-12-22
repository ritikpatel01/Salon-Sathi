import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import test from "node:test";
import react from "@vitejs/plugin-react";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { build } from "vite";
import { weekdays, profileForm, editProfileDraft, prepareProfile, hoursForm, editHoursDraft, prepareHours } from "./settingsForms.js";
import { bookingForm, editBookingDraft, prepareBooking } from "./settingsBookingForm.js";

const salon = {
  salonName: "Fixture Salon", phone: "+977 9800000000", email: "owner-contact@example.test",
  address: { street: "Main street", city: "Kathmandu", country: "Nepal" }, workingHours: { monday: "09:00-17:00" },
};

test("profile form validates and sends supported changed fields while preserving business hours", () => {
  const form = profileForm(salon);
  assert.deepEqual(prepareProfile(form, salon), { body: {} });
  assert.deepEqual(prepareProfile({ ...form, city: "Lalitpur", email: " CONTACT@EXAMPLE.TEST " }, salon), {
    body: { email: "contact@example.test", address: { city: "Lalitpur" } },
  });
  assert.match(prepareProfile({ ...form, phone: "invalid" }, salon).error, /phone number/);
  assert.match(prepareProfile({ ...form, email: "invalid" }, salon).error, /contact email/);
  assert.match(prepareProfile({ ...form, logo: "http://example.test/logo" }, salon).error, /HTTPS/);
});

test("hours form covers all seven days and rejects reversed or incomplete open times", () => {
  const form = hoursForm(salon);
  assert.deepEqual(Object.keys(form), weekdays);
  assert.deepEqual(form.monday, { enabled: true, opening: "09:00", closing: "17:00" });
  assert.equal(form.sunday.enabled, false);
  assert.match(prepareHours({ ...form, sunday: { enabled: true, opening: "09:00", closing: "" } }, salon).error, /Sunday/);
  assert.match(prepareHours({ ...form, monday: { ...form.monday, closing: "09:00" } }, salon).error, /Monday/);
  assert.deepEqual(prepareHours({ ...form, monday: { ...form.monday, enabled: false } }, salon), { body: { workingHours: { monday: "" } } });
  const old = { ...salon, workingHours: { monday: "09:00-17:00-extra" } };
  assert.match(prepareHours(hoursForm(old), old).error, /Monday/);
});

test("a profile save refreshes untouched Tuesday hours and preserves the unsaved Monday edit", () => {
  const before = { ...salon, workingHours: { monday: "09:00-17:00", tuesday: "09:00-17:00" } };
  const hoursDraft = editHoursDraft({}, before, "monday", { closing: "18:00" });
  const profileDraft = editProfileDraft({}, before, "description", "New description");
  assert.deepEqual(prepareProfile(profileDraft, before), { body: { description: "New description" } });

  const after = { ...before, description: "New description", workingHours: { ...before.workingHours, tuesday: "09:00-16:00" } };
  assert.equal(hoursForm(after, hoursDraft).monday.closing, "18:00");
  assert.equal(hoursForm(after, hoursDraft).tuesday.closing, "16:00");
  assert.deepEqual(prepareHours(hoursDraft, after), { body: { workingHours: { monday: "09:00-18:00" } } });
});

test("reloading and retrying keep dirty values while reverted fields follow the server", () => {
  const before = { ...salon, workingHours: { monday: "09:00-17:00", tuesday: "09:00-17:00" } };
  const monday = editHoursDraft({}, before, "monday", { closing: "18:00" });
  const bothDays = editHoursDraft(monday, before, "tuesday", { closing: "19:00" });
  const hoursDraft = editHoursDraft(bothDays, before, "tuesday", { closing: "17:00" });
  const profileDraft = editProfileDraft({}, before, "city", "Lalitpur");
  assert.deepEqual(editProfileDraft(profileDraft, before, "city", "Kathmandu"), {});
  assert.deepEqual(prepareHours(hoursDraft, before), { body: { workingHours: { monday: "09:00-18:00" } } });

  const reloaded = { ...before, salonName: "Updated elsewhere", workingHours: { monday: "10:00-17:00", tuesday: "09:00-16:00" } };
  assert.equal(profileForm(reloaded, profileDraft).salonName, "Updated elsewhere");
  assert.equal(profileForm(reloaded, profileDraft).city, "Lalitpur");
  assert.deepEqual(prepareProfile(profileDraft, reloaded), { body: { address: { city: "Lalitpur" } } });
  assert.equal(hoursForm(reloaded, hoursDraft).tuesday.closing, "16:00");
  const retry = prepareHours(hoursDraft, reloaded);
  assert.deepEqual(retry, { body: { workingHours: { monday: "10:00-18:00" } } });

  const committed = { ...reloaded, workingHours: { ...reloaded.workingHours, ...retry.body.workingHours } };
  assert.deepEqual(prepareHours(hoursDraft, committed), { body: {} });
  assert.deepEqual(prepareProfile(profileDraft, committed), { body: { address: { city: "Lalitpur" } } });
});

test("a dirty time remains visible if its day was closed elsewhere", () => {
  const draft = editHoursDraft({}, salon, "monday", { closing: "18:00" });
  const reloaded = { ...salon, workingHours: { monday: "" } };
  assert.deepEqual(hoursForm(reloaded, draft).monday, { enabled: true, opening: "", closing: "18:00" });
  assert.match(prepareHours(draft, reloaded).error, /opening and later closing time for Monday/);
  const closed = editHoursDraft(draft, reloaded, "monday", { enabled: false });
  assert.deepEqual(prepareHours(closed, reloaded), { body: {} });
});

test("contact email validation agrees with the server and does not resend untouched valid addresses", () => {
  const { updateSalonSchema } = createRequire(import.meta.url)("../../../server/src/validations/salonValidation.js");
  const longest = `${"a".repeat(242)}@example.com`;
  const valid = ["", "  ", "CONTACT@EXAMPLE.TEST", "o'neil+salon@sub.example.com", "first.last@example.co.uk", longest];
  const invalid = ["a..b@example.test", ".alice@example.test", "alice.@example.test", "ali ce@example.test", "alice@-example.test",
    "alice@example.c", "alice@example", "alice@example..test", "é@example.test", "alice'@example.test", `a${longest}`];

  for (const email of [...valid, ...invalid]) {
    const expected = valid.includes(email);
    const prepared = prepareProfile({ email }, salon);
    const server = updateSalonSchema.safeParse({ email });
    assert.equal(server.success, expected, email);
    assert.equal(Boolean(prepared.body), server.success, email);
    if (server.success) assert.equal(prepared.body.email, server.data.email, email);
  }
  const existing = { ...salon, email: "Legacy.Contact@Example.TEST" };
  assert.deepEqual(prepareProfile({ description: "New description" }, existing), { body: { description: "New description" } });
  assert.deepEqual(prepareProfile({}, existing), { body: {} });
});

const render = (View, props) => renderToStaticMarkup(createElement(View, props));

async function loadViews(filename, overrides = {}) {
  const entry = fileURLToPath(new URL(filename, import.meta.url));
  const { output } = await build({
    configFile: false, envDir: false, envPrefix: "SALONSATHI_TEST_UNUSED_", logLevel: "silent", plugins: [react()],
    build: { ssr: entry, write: false, rollupOptions: { output: { format: "cjs" } } },
  });
  const chunk = output.find((item) => item.type === "chunk" && item.isEntry);
  const fixture = { exports: {} };
  const requireModule = createRequire(import.meta.url);
  new Function("require", "module", "exports", chunk.code)((name) => overrides[name] ?? requireModule(name), fixture, fixture.exports);
  return fixture.exports;
}

test("Settings renders navigation, loading, empty, retry, success, validation and conflict messages offline", async () => {
  const { default: SettingsSection, SettingsEditor, SettingsLoadState, SettingsFeedback } = await loadViews("./SettingsSection.jsx", {
    react: { ...createRequire(import.meta.url)("react"), useContext: () => ({ user: { name: "Fixture Owner", email: "owner@example.test", preferredLanguage: "en", isActive: true }, setUser() {}, logout: async () => {} }) },
    "react-router-dom": { useNavigate: () => () => {} },
  });
  assert.match(render(SettingsSection), /Loading salon settings/);
  const settings = render(SettingsEditor, { initialSalon: salon });
  for (const tab of ["Business Profile", "Business Hours", "Booking Settings", "Notifications"]) assert.ok(settings.includes(tab));
  assert.match(render(SettingsLoadState, { status: "error", error: { response: { status: 404 } } }), /No salon profile is available.*Retry/);
  assert.match(render(SettingsLoadState, { status: "error", error: new Error("Service unavailable") }), /role="alert"[^>]*>Service unavailable.*Retry/);
  assert.match(render(SettingsFeedback, { saving: true }), /Saving changes/);
  assert.match(render(SettingsFeedback, { reloading: true }), /Reloading saved settings/);
  assert.match(render(SettingsFeedback, { message: "Business hours saved." }), /role="status"[^>]*>Business hours saved/);
  assert.match(render(SettingsFeedback, { error: prepareProfile({ ...profileForm(salon), phone: "bad" }, salon).error }), /role="alert"[^>]*>Enter a business phone/);
  assert.match(render(SettingsFeedback, { error: "An existing appointment conflicts with the proposed business hours." }), /role="alert"[^>]*>An existing appointment conflicts/);
});

const savedBooking = { enabled: false, slug: null, confirmationMode: "approval", minimumLeadMinutes: 60, bookingHorizonDays: 30, showPhone: false };

test("booking notices support legacy defaults, trimming, clearing and bounded updates", async () => {
  assert.equal(bookingForm(savedBooking).cancellationInstructions, "");
  assert.deepEqual(prepareBooking({ cancellationInstructions: "  Call to cancel.  " }, savedBooking), {
    body: { cancellationInstructions: "Call to cancel." },
  });
  assert.deepEqual(prepareBooking({ reschedulingInstructions: "" }, { ...savedBooking, reschedulingInstructions: "Ask for a new slot." }), {
    body: { reschedulingInstructions: "" },
  });
  assert.match(prepareBooking({ reschedulingInstructions: "x".repeat(501) }, savedBooking).error, /500 characters/);
  const { BookingEditor } = await loadViews("./BookingSettings.jsx");
  const html = render(BookingEditor, { initial: { settings: { ...savedBooking, cancellationInstructions: "Call to cancel." } } });
  assert.match(html, /Cancellation instructions/);
  assert.match(html, /Call to cancel/);
  assert.match(html, /Rescheduling instructions/);
});

test("appointment history renders saved transitions in Kathmandu and shows a legacy empty state", async () => {
  const { AppointmentStatusHistory } = await loadViews("./AppointmentManagement.jsx");
  const events = [
    { from: null, to: "pending", at: "2030-01-07T04:15:00.000Z", actor: "public" },
    { from: "pending", to: "expired", at: "2030-01-07T04:45:00.000Z", actor: "system" },
  ];
  const html = render(AppointmentStatusHistory, { events });
  assert.match(html, /Booked as pending/);
  assert.match(html, /pending → expired/);
  assert.match(html, /System/);
  assert.match(html, /10:30 Kathmandu/);
  assert.match(render(AppointmentStatusHistory, {}), /No status changes recorded/);
});

// Drive the Settings hook handlers with a mock Axios adapter, without a browser or live services.
async function settingsFixture(filename, handleRequest) {
  let index = 0;
  const slots = [];
  const effects = [];
  const react = {
    createContext: () => ({ Provider: ({ children }) => children }),
    useContext: () => ({ user: { name: "Fixture Owner", email: "owner@example.test", preferredLanguage: "en", isActive: true }, setUser() {}, logout: async () => {} }),
    useState(initial) {
      const slot = index++;
      if (!(slot in slots)) slots[slot] = typeof initial === "function" ? initial() : initial;
      return [slots[slot], (value) => { slots[slot] = typeof value === "function" ? value(slots[slot]) : value; }];
    },
    useRef(initial) {
      const slot = index++;
      slots[slot] ??= { current: initial };
      return slots[slot];
    },
    useEffect(callback, dependencies) {
      const slot = index++;
      const previous = slots[slot];
      if (previous && dependencies.every((value, key) => Object.is(value, previous.dependencies[key]))) return;
      effects.push(() => {
        previous?.cleanup?.();
        slots[slot] = { dependencies, cleanup: callback() };
      });
    },
  };
  const axios = createRequire(import.meta.url)("axios");
  const views = await loadViews(filename, {
    react,
    axios: { ...axios, create: (options) => axios.create({ ...options, adapter: async (config) => ({ data: await handleRequest(config), status: 200, headers: {}, config }) }) },
  });
  return {
    views,
    draw(View, props) {
      index = 0;
      const tree = View(props);
      effects.splice(0).forEach((effect) => effect());
      return tree;
    },
  };
}

const session = { _sessionGeneration: 0 };
const submit = { preventDefault() {} };
const settleRequests = () => new Promise((resolve) => setTimeout(resolve, 0));

function findElement(node, predicate) {
  if (!node?.props) return undefined;
  if (predicate(node)) return node;
  for (const child of [node.props.children].flat(Infinity)) {
    const match = findElement(child, predicate);
    if (match) return match;
  }
}

test("only a successful Business Hours save advances the mounted Booking Settings refresh revision", async () => {
  let rejectSave = true;
  const savedSalon = { ...salon, workingHours: { ...salon.workingHours, monday: "09:00-18:00" } };
  const { views, draw } = await settingsFixture("./SettingsSection.jsx", async (config) => {
    if (config.url === "/csrf-token") return { csrfToken: "settings-test-token" };
    assert.equal(config.method, "put");
    assert.equal(config.url, "/salons/my-salon");
    const body = JSON.parse(config.data);
    if (body.address) {
      assert.deepEqual(body, { address: { city: "Lalitpur" } });
      return { salon: { ...savedSalon, address: { ...savedSalon.address, city: "Lalitpur" } } };
    }
    assert.deepEqual(body, { workingHours: { monday: "09:00-18:00" } });
    if (rejectSave) throw new Error("Conflict in fixture");
    return { salon: savedSalon };
  });
  const settings = () => draw(views.SettingsEditor, { initialSalon: salon, session });
  const select = (label) => findElement(settings(), (node) => node.type === "button" && node.props.children === label).props.onClick();
  const revision = () => findElement(settings(), (node) => node.props.hoursRevision !== undefined).props.hoursRevision;
  const profileFields = () => findElement(settings(), (node) => node.props.values?.salonName).props;
  profileFields().onChange("city", "Lalitpur");
  select("Booking Settings");
  select("Business Hours");
  findElement(settings(), (node) => node.props.values?.monday).props.onChange("monday", { closing: "18:00" });
  const save = () => findElement(settings(), (node) => node.type === "form").props.onSubmit(submit);
  await save();
  assert.equal(revision(), 0);
  rejectSave = false;
  await save();
  assert.equal(revision(), 1);
  select("Business Profile");
  assert.equal(profileFields().values.city, "Lalitpur");
  await save();
  assert.equal(revision(), 1);
});

test("rapid language changes save in order and a failed latest save shows an honest retry state", async () => {
  const pending = [];
  let failNext = false;
  const { views, draw } = await settingsFixture("./LanguagePreferences.jsx", async (config) => {
    if (config.url === "/csrf-token") return { csrfToken: "language-test-token" };
    const body = JSON.parse(config.data);
    pending.push(body.preferredLanguage);
    if (failNext) { failNext = false; throw new Error("offline fixture"); }
    return {};
  });
  const view = () => draw(views.default || views, {});
  const choose = (label) => findElement(view(), (node) => node.type === "button" && node.props.children === label).props.onClick();
  choose("नेपाली");
  choose("हिन्दी");
  await settleRequests();
  await settleRequests();
  assert.deepEqual(pending, ["ne", "hi"]);
  assert.equal(findElement(view(), (node) => node.type === "button" && node.props.children === "हिन्दी").props["aria-pressed"], true);

  failNext = true;
  choose("नेपाली");
  await settleRequests();
  await settleRequests();
  assert.match(renderToStaticMarkup(view()), /यो भाषा सुरक्षित गर्न सकिएन/);
  assert.ok(findElement(view(), (node) => node.type === "button" && node.props.children === "फिर कोशिश करें"));
});

test("the hours refresh replaces old readiness and rebases only untouched Booking values", async () => {
  const initial = { session, settings: savedBooking, deploymentReady: true, readiness: { openingHoursValid: false } };
  const urls = [];
  const { views, draw } = await settingsFixture("./BookingSettings.jsx", async (config) => {
    urls.push(config.url);
    assert.equal(config.method, "get");
    return { ...initial, settings: { ...savedBooking, minimumLeadMinutes: 90 }, readiness: { openingHoursValid: true } };
  });
  const booking = (hoursRevision) => draw(views.BookingEditor, { initial, hoursRevision, initialHoursRevision: 0 });
  assert.match(renderToStaticMarkup(booking(0)), /Set valid Business Hours/);
  assert.deepEqual(urls, []);
  findElement(booking(0), (node) => node.type === "input" && node.props.max === 30).props.onChange({ target: { value: "18" } });
  const pending = renderToStaticMarkup(booking(1));
  assert.match(pending, /Checking booking readiness/);
  assert.doesNotMatch(pending, /Set valid Business Hours/);
  await settleRequests();
  const refreshed = booking(1);
  assert.deepEqual(urls, ["/salons/my-salon/booking-settings"]);
  assert.doesNotMatch(renderToStaticMarkup(refreshed), /Set valid Business Hours|Checking booking readiness/);
  assert.equal(findElement(refreshed, (node) => node.type === "input" && node.props.max === 30).props.value, "18");
  assert.equal(findElement(refreshed, (node) => node.type === "input" && node.props.max === 1440).props.value, "90");
});

test("failed automatic readiness refresh hides stale hours guidance and offers a retry without losing edits", async () => {
  const initial = { session, settings: savedBooking, deploymentReady: true, readiness: { openingHoursValid: false } };
  let calls = 0;
  const { views, draw } = await settingsFixture("./BookingSettings.jsx", async () => {
    calls += 1;
    if (calls === 1) throw new Error("Fixture request failed");
    return { ...initial, readiness: { openingHoursValid: true } };
  });
  const booking = (hoursRevision) => draw(views.BookingEditor, { initial, hoursRevision, initialHoursRevision: 0 });
  findElement(booking(0), (node) => node.type === "input" && node.props.max === 30).props.onChange({ target: { value: "18" } });
  booking(1);
  await settleRequests();
  const failed = booking(1);
  assert.match(renderToStaticMarkup(failed), /Could not refresh booking readiness.*Fixture request failed/);
  assert.doesNotMatch(renderToStaticMarkup(failed), /Set valid Business Hours/);
  assert.equal(findElement(failed, (node) => node.type === "input" && node.props.max === 30).props.value, "18");
  await findElement(failed, (node) => node.type === "button" && node.props.children === "Retry readiness check").props.onClick();
  const recovered = booking(1);
  assert.equal(calls, 2);
  assert.match(renderToStaticMarkup(recovered), /Unsaved edits were kept/);
  assert.equal(findElement(recovered, (node) => node.type === "input" && node.props.max === 30).props.value, "18");
});

test("booking settings validate form values and submit only changes supported by the API", () => {
  const { bookingSettings } = createRequire(import.meta.url)("../../../server/src/validations/publicBookingValidation.js");
  assert.deepEqual(prepareBooking({}, savedBooking), { body: {} });
  assert.match(prepareBooking({ enabled: true }, savedBooking).error, /booking link name/);
  assert.match(prepareBooking({ minimumLeadMinutes: "29" }, savedBooking).error, /at least 30/);
  assert.match(prepareBooking({ bookingHorizonDays: "31" }, savedBooking).error, /1 to 30/);
  assert.match(prepareBooking({ slug: "example--test" }, savedBooking).error, /link name/);
  const enable = prepareBooking({ enabled: true, slug: " Fixture-Salon ", confirmationMode: "automatic", minimumLeadMinutes: "0", showPhone: true }, savedBooking);
  assert.deepEqual(bookingSettings.parse(enable.body), { enabled: true, slug: "fixture-salon", confirmationMode: "automatic", minimumLeadMinutes: 0, showPhone: true });
  const published = { ...savedBooking, enabled: true, slug: "fixture-salon" };
  assert.match(prepareBooking({ slug: "different-salon" }, published).error, /permanent/);
  assert.deepEqual(prepareBooking({ enabled: false }, published).body, { enabled: false });
});

test("booking drafts remain independent of profile and hours edits and rebase only untouched values", () => {
  const bookingDraft = editBookingDraft({}, savedBooking, "bookingHorizonDays", "18");
  const profileDraft = editProfileDraft({}, salon, "description", "Updated description");
  const hoursDraft = editHoursDraft({}, salon, "monday", { closing: "18:00" });

  assert.deepEqual(prepareProfile(profileDraft, salon).body, { description: "Updated description" });
  const laterSalon = { ...salon, description: "Updated description" };
  assert.deepEqual(prepareHours(hoursDraft, laterSalon).body, { workingHours: { monday: "09:00-18:00" } });

  const laterBooking = { ...savedBooking, minimumLeadMinutes: 90, showPhone: true };
  assert.equal(bookingForm(laterBooking, bookingDraft).minimumLeadMinutes, "90");
  assert.deepEqual(prepareBooking(bookingDraft, laterBooking).body, { bookingHorizonDays: 18 });
  assert.deepEqual(prepareHours(hoursDraft, laterSalon).body, { workingHours: { monday: "09:00-18:00" } });
  assert.deepEqual(editBookingDraft(bookingDraft, laterBooking, "bookingHorizonDays", "30"), {});
});

test("booking settings display gate explanations, the saved policy and a permanent link name", async () => {
  const { default: BookingSettings, BookingEditor } = await loadViews("./BookingSettings.jsx");
  assert.match(render(BookingSettings), /Loading booking settings/);
  const blocked = render(BookingEditor, { initial: { settings: savedBooking, deploymentReady: false, readiness: { profileComplete: false, openingHoursValid: false } } });
  assert.match(blocked, /deployment must pass/);
  assert.match(blocked, /Complete your Business Profile/);
  assert.match(blocked, /Set valid Business Hours/);
  assert.match(blocked, /Choose a booking link name/);
  assert.match(blocked, /Existing appointments and holds/);
  const url = "https://booking.example.test/book/fixture-salon";
  const ready = render(BookingEditor, { initial: { settings: { ...savedBooking, slug: "fixture-salon", enabled: true }, deploymentReady: true, bookingUrl: url } });
  assert.match(ready, /href="https:\/\/booking.example.test\/book\/fixture-salon"/);
  assert.match(ready, /readOnly="" value="fixture-salon"/);
  assert.match(ready, /Owner approves bookings/);
  assert.doesNotMatch(ready, /deployment must pass/);
});

test("notification settings expose optional in-app categories and keep security alerts enabled", async () => {
  const { default: NotificationSettings, NotificationList } = await loadViews("./NotificationSettings.jsx");
  const loading = render(NotificationSettings);
  assert.match(loading, /Loading notifications/);
  assert.match(loading, /appointment updates/i);
  assert.match(loading, /inventory alerts/i);
  assert.match(loading, /Security alerts/i);
  assert.match(loading, /Always on/i);
  assert.equal(loading.match(/role="switch"/g)?.length, 2);
  assert.doesNotMatch(loading.slice(loading.indexOf("Security alerts")), /<input|role="switch"/i);
  assert.doesNotMatch(loading, /email|sms|whatsapp|push/i);
  assert.match(render(NotificationList, { notifications: [], unreadCount: 0 }), /No notifications/);
  const visible = render(NotificationList, { notifications: [
    { _id: "fixture", title: "Out-of-stock report", message: "A staff member reported an item.", createdAt: "2030-01-07T03:00:00Z", readAt: null },
  ], unreadCount: 1 });
  assert.match(visible, /1 unread/);
  assert.match(visible, /Out-of-stock report/);
  assert.match(visible, /Kathmandu/);
  assert.doesNotMatch(visible, /Mark read|email|sms|whatsapp|push/i);
});
