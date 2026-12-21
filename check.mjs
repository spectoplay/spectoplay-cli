// Проверка бота: манифест. Одна и та же у автора (mpsp dev, check,
// pack) и у сервера при вшитье — поэтому ядро, checkBot, не знает ни о
// файлах, ни о Node: ему дают манифест и тексты файлов.
//
// Ошибка — бота нельзя запустить или вшить. Предупреждение — можно, но,
// скорее всего, что-то сломается: телефон запретит то, о чём бот не сказал
// (docs/source-contract.md, `permissions`).

// As the app reads it (SourceManifest): a scheme — http, https, ws, wss —
// or none, a host or `*.` before it, a port.
const PLACE = /^((https?|wss?):\/\/)?(\*\.)?[a-z0-9-]+(\.[a-z0-9-]+)*(:\d{1,5})?$/;

/** Годна ли ссылка из `downloads`: только https, не длиннее 300. */
const isDownload = (link) => typeof link === 'string' && link.startsWith('https://') && link.length <= 300;

/**
 * Откуда скачать пакеты бота (`downloads` манифеста): годные ссылки, не
 * больше пяти. Так же их читает приложение (SourceManifest.downloads), и
 * сервер отдаёт их с версией в /api/latest.
 */
export function downloadsOf(manifest) {
  return (Array.isArray(manifest.downloads) ? manifest.downloads : []).filter(isDownload).slice(0, 5);
}

/** Проверяет манифест и тексты файлов: { errors, warnings, manifest }. */
export function checkBot(manifest, files) {
  const errors = [];
  const warnings = [];
  const need = (value, name) => {
    if (value === undefined || value === null || value === '') errors.push(`в манифесте нет «${name}»`);
  };

  need(manifest.id, 'id');
  need(manifest.handle, 'handle');
  need(manifest.name, 'name');
  need(manifest.version, 'version');
  need(manifest.protocol, 'protocol');
  need(manifest.runtime?.type, 'runtime.type');
  if (manifest.runtime?.type && manifest.runtime.type !== 'webview') errors.push(`runtime.type «${manifest.runtime.type}» — приложение знает только webview`);
  need(manifest.runtime?.origin, 'runtime.origin');
  if (!Array.isArray(manifest.runtime?.files) || !manifest.runtime.files.length) errors.push('runtime.files — пустой список');
  if (manifest.protocol !== undefined && manifest.protocol !== 1) errors.push(`protocol ${manifest.protocol} — приложение знает 1`);

  // Половина со своей страницей — своим адресом и своими файлами (VK Видео
  // на m.vkvideo.ru). Её файлы — из runtime.files бота: упаковывается он.
  for (const [kind, section] of Object.entries(manifest.sections ?? {})) {
    const own = section?.runtime;
    if (!own) continue;
    if (own.type !== 'webview') errors.push(`sections.${kind}.runtime.type «${own.type}» — приложение знает только webview`);
    need(own.origin, `sections.${kind}.runtime.origin`);
    if (!Array.isArray(own.files) || !own.files.length) errors.push(`sections.${kind}.runtime.files — пустой список`);
    for (const file of own.files ?? []) {
      if (!(manifest.runtime?.files ?? []).includes(file)) errors.push(`sections.${kind}.runtime.files: ${file} нет в runtime.files плагина`);
    }
  }

  // Разрешения: строка с причиной, иначе не даются.
  const permissions = manifest.permissions ?? {};
  for (const name of ['eval', 'wasm', 'browser']) {
    if (name in permissions && !(typeof permissions[name] === 'string' && permissions[name].trim())) {
      warnings.push(`permissions.${name} без причины — разрешение не дадут; напишите, зачем`);
    }
  }
  for (const raw of permissions.domains ?? []) {
    if (!PLACE.test(String(raw).trim().toLowerCase())) warnings.push(`permissions.domains: «${raw}» — не адрес, телефон его пропустит`);
  }

  // Откуда скачать обновление: без годной ссылки телефон скажет только
  // «возьмите у автора».
  if (manifest.downloads !== undefined && !Array.isArray(manifest.downloads)) errors.push('downloads — должен быть список ссылок');
  for (const link of Array.isArray(manifest.downloads) ? manifest.downloads : []) {
    if (!isDownload(link)) warnings.push(`downloads: «${link}» — не https-ссылка (или длиннее 300), телефон её не покажет`);
  }
  if (Array.isArray(manifest.downloads) && manifest.downloads.length > 5) warnings.push('downloads: больше пяти ссылок — телефон покажет первые пять');

  // Настройки — плагина и каждой половины. Секрет с умолчанием — уже не
  // секрет; список берёт варианты у расширения плагина.
  const extensions = Array.isArray(manifest.extensions) ? manifest.extensions : [];
  const settings = [
    ...(manifest.settings ?? []),
    ...Object.values(manifest.sections ?? {}).flatMap((section) => section?.settings ?? []),
  ];
  for (const setting of settings) {
    const name = `настройка «${setting?.key}»`;
    if (!['choice', 'toggle', 'text', 'secret', 'list'].includes(setting?.type)) {
      warnings.push(`${name}: тип «${setting?.type}» приложение не знает — её не будет`);
    }
    if (setting?.type === 'secret' && setting.default) errors.push(`${name}: у secret не может быть default`);
    if (setting?.type === 'list') {
      if (typeof setting.source !== 'string' || !setting.source) errors.push(`${name}: у list нет source — расширения, которое отдаёт варианты`);
      else if (!extensions.includes(setting.source)) warnings.push(`${name}: source «${setting.source}» нет в extensions — приложение его не вызовет`);
      if (setting.many !== undefined && typeof setting.many !== 'boolean') warnings.push(`${name}: many — true или false`);
    }
  }

  // Код не проверяется: поиск по шаблонам обходит кто угодно, а на честных
  // ботах он только ошибался (ключ YouTube за «токен», адреса из
  // комментариев библиотеки). Что код может, решает телефон — CSP из
  // манифеста. Одна подсказка автору: eval без разрешения не сработает.
  if (!permissions.eval && Object.values(files).some((text) => /\beval\s*\(|new\s+Function\s*\(/.test(text))) {
    warnings.push('в коде есть eval или new Function, а permissions.eval нет — телефон их запретит');
  }

  return { errors, warnings, manifest };
}
