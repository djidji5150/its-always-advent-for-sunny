(function () {
  "use strict";

  var SESSION_KEY = "sunny-session";
  var RATING_KEY = "sunny-ratings";
  var CATCH_LEGACY_KEY = "sunny-catch";
  var CATCH_CLAIMED_KEY = "sunny-catch-claimed";
  var HIGHSCORE_KEY = "sunny-highscores";
  var PASSWORD_SHA256 = {
    bighardsun: "5f0f6a885b38d2d370df9daccca0d719630882368143217858f1bec9a1a7378b",
    admin: "8c6976e5b5410415bde908bd4dee15dfb167a9c873fc4bb8a81f6f2ab448a918"
  };

  function currentUser() {
    try {
      var name = localStorage.getItem(SESSION_KEY);
      if (name && Object.prototype.hasOwnProperty.call(PASSWORD_SHA256, name)) return name;
    } catch (err) {}
    return "";
  }

  function catchStorageKey(username) {
    return "sunny-catch:" + username;
  }

  function wholeBest(value) {
    var number = Number(value);
    if (!isFinite(number) || number <= 0) return 0;
    return Math.floor(number);
  }

  var BOARD_URL = "https://jsonstorage.com/92CfufSB6xH5ud";
  var BOARD_KEY = "aS2z-UO7ZMQP7KbhR35P9_S4SpCoL5L-";
  var board = { ratings: {}, highscores: [], catch: {} };
  var boardPush = Promise.resolve();
  var pushDepth = 0;
  var catchStarted = false;

  function knownUser(name) {
    return typeof name === "string" && Object.prototype.hasOwnProperty.call(PASSWORD_SHA256, name);
  }

  function cleanScore(value) {
    var score = Math.round(Number(value));
    if (!isFinite(score) || score < 0 || score > 10) return null;
    return score;
  }

  function cleanCatch(value) {
    if (!value || typeof value !== "object") return null;
    var best = wholeBest(value.best);
    var score = wholeBest(value.score);
    var lives = Number(value.lives);
    if (!(lives >= 0 && lives <= 9)) lives = 9;
    if (score > best) best = score;
    return { best: best, score: score, lives: lives };
  }

  function sortByName(rows) {
    return rows.slice().sort(function (a, b) {
      if (a.name < b.name) return -1;
      if (a.name > b.name) return 1;
      return 0;
    });
  }

  function cleanBoard(raw) {
    var next = { ratings: {}, highscores: [], catch: {} };
    if (!raw || typeof raw !== "object") return next;
    var ratings = raw.ratings;
    if (ratings && typeof ratings === "object" && !Array.isArray(ratings)) {
      Object.keys(ratings).forEach(function (date) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return;
        var day = ratings[date];
        if (!day || typeof day !== "object" || Array.isArray(day)) return;
        var cleanDay = {};
        Object.keys(PASSWORD_SHA256).forEach(function (name) {
          if (!Object.prototype.hasOwnProperty.call(day, name)) return;
          var score = cleanScore(day[name]);
          if (score == null) return;
          cleanDay[name] = score;
        });
        if (Object.keys(cleanDay).length) next.ratings[date] = cleanDay;
      });
    }
    var bestByName = {};
    if (Array.isArray(raw.highscores)) {
      raw.highscores.forEach(function (row) {
        if (!row || !knownUser(row.name)) return;
        var best = wholeBest(row.best);
        if (!Object.prototype.hasOwnProperty.call(bestByName, row.name) || best > bestByName[row.name]) {
          bestByName[row.name] = best;
        }
      });
    }
    next.highscores = sortByName(Object.keys(bestByName).map(function (name) {
      return { name: name, best: bestByName[name] };
    }));
    var caught = raw.catch;
    if (caught && typeof caught === "object" && !Array.isArray(caught)) {
      Object.keys(PASSWORD_SHA256).forEach(function (name) {
        var saved = cleanCatch(caught[name]);
        if (saved) next.catch[name] = saved;
      });
    }
    return next;
  }

  function boardFromLocal() {
    var ratings = {};
    var highscores = [];
    try { ratings = JSON.parse(localStorage.getItem(RATING_KEY) || "{}"); } catch (err) {}
    try { highscores = JSON.parse(localStorage.getItem(HIGHSCORE_KEY) || "[]"); } catch (err) {}
    var next = cleanBoard({ ratings: ratings, highscores: highscores, catch: {} });
    Object.keys(PASSWORD_SHA256).forEach(function (name) {
      try {
        var raw = localStorage.getItem(catchStorageKey(name));
        if (!raw) return;
        var saved = cleanCatch(JSON.parse(raw));
        if (saved) next.catch[name] = saved;
      } catch (err) {}
    });
    return next;
  }

  function cacheBoard(snapshot) {
    try {
      localStorage.setItem(RATING_KEY, JSON.stringify(snapshot.ratings));
      localStorage.setItem(HIGHSCORE_KEY, JSON.stringify(snapshot.highscores));
      Object.keys(PASSWORD_SHA256).forEach(function (name) {
        if (!snapshot.catch[name]) return;
        localStorage.setItem(catchStorageKey(name), JSON.stringify(snapshot.catch[name]));
      });
    } catch (err) {}
  }

  function preferCatch(local, remote) {
    if (!local) return remote || null;
    if (!remote) return local;
    if (local.best !== remote.best) return local.best > remote.best ? local : remote;
    if (local.score !== remote.score) return local.score > remote.score ? local : remote;
    if (local.lives !== remote.lives) return local.lives < remote.lives ? local : remote;
    return remote;
  }

  function mergeBoot(remote, local) {
    var next = cleanBoard(remote);
    Object.keys(local.ratings).forEach(function (date) {
      if (!next.ratings[date]) next.ratings[date] = {};
      Object.keys(local.ratings[date]).forEach(function (name) {
        if (!Object.prototype.hasOwnProperty.call(next.ratings[date], name)) {
          next.ratings[date][name] = local.ratings[date][name];
        }
      });
    });
    var bestByName = {};
    next.highscores.forEach(function (row) { bestByName[row.name] = row.best; });
    local.highscores.forEach(function (row) {
      if (!Object.prototype.hasOwnProperty.call(bestByName, row.name) || row.best > bestByName[row.name]) {
        bestByName[row.name] = row.best;
      }
    });
    Object.keys(local.catch).concat(Object.keys(next.catch)).forEach(function (name) {
      var saved = 0;
      if (local.catch[name]) saved = Math.max(saved, local.catch[name].best);
      if (next.catch[name]) saved = Math.max(saved, next.catch[name].best);
      if (!Object.prototype.hasOwnProperty.call(bestByName, name) || saved > bestByName[name]) {
        bestByName[name] = saved;
      }
    });
    next.highscores = sortByName(Object.keys(bestByName).map(function (name) {
      return { name: name, best: bestByName[name] };
    }));
    Object.keys(PASSWORD_SHA256).forEach(function (name) {
      var chosen = preferCatch(local.catch[name], next.catch[name]);
      if (chosen) next.catch[name] = chosen;
    });
    return next;
  }

  function fetchBoard() {
    return fetch(BOARD_URL + "?t=" + Date.now(), { cache: "no-store" }).then(function (res) {
      if (!res.ok) throw new Error("board");
      return res.json();
    }).then(cleanBoard);
  }

  function putBoard(snapshot) {
    return fetch(BOARD_URL, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        "X-Bin-Key": BOARD_KEY
      },
      body: JSON.stringify(snapshot)
    }).then(function (res) {
      if (!res.ok) throw new Error("board");
    });
  }

  function publishChange(apply) {
    pushDepth += 1;
    boardPush = boardPush.then(function () {
      return fetchBoard().catch(function () {
        return cleanBoard(board);
      }).then(function (remote) {
        apply(remote);
        board = remote;
        cacheBoard(board);
        return putBoard(board);
      }).then(function () {
        paintHighscores();
        refreshRates();
      });
    }).catch(function () {}).then(function () {
      pushDepth -= 1;
    });
  }

  function pullBoard() {
    if (pushDepth > 0) return Promise.resolve();
    return fetchBoard().then(function (remote) {
      var mine = catchStarted && player ? board.catch[player] : null;
      Object.keys(board.ratings).forEach(function (date) {
        if (!remote.ratings[date]) remote.ratings[date] = {};
        Object.keys(board.ratings[date]).forEach(function (name) {
          if (!Object.prototype.hasOwnProperty.call(remote.ratings[date], name)) {
            remote.ratings[date][name] = board.ratings[date][name];
          }
        });
      });
      var bestByName = {};
      remote.highscores.forEach(function (row) { bestByName[row.name] = row.best; });
      board.highscores.forEach(function (row) {
        if (!Object.prototype.hasOwnProperty.call(bestByName, row.name) || row.best > bestByName[row.name]) {
          bestByName[row.name] = row.best;
        }
      });
      remote.highscores = sortByName(Object.keys(bestByName).map(function (name) {
        return { name: name, best: bestByName[name] };
      }));
      if (mine) remote.catch[player] = mine;
      board = remote;
      cacheBoard(board);
      paintHighscores();
      refreshRates();
    }).catch(function () {});
  }

  function bootBoard() {
    var local = board;
    return fetchBoard().then(function (remote) {
      var merged = mergeBoot(remote, local);
      if (catchStarted && player && board.catch[player]) merged.catch[player] = board.catch[player];
      board = merged;
      cacheBoard(board);
      paintHighscores();
      refreshRates();
      if (!catchStarted && JSON.stringify(remote) !== JSON.stringify(merged)) return putBoard(merged);
    }).catch(function () {});
  }

  function readHighscores() {
    return board.highscores.map(function (row) {
      return { name: row.name, best: row.best };
    });
  }

  function writeHighscores(rows) {
    board.highscores = cleanBoard({ highscores: rows }).highscores;
    cacheBoard(board);
  }

  function bestFromCatch(username) {
    var saved = cleanCatch(board.catch[username]);
    if (!saved) return null;
    return saved.best;
  }

  function rememberBest(username, best) {
    if (!username || !Object.prototype.hasOwnProperty.call(PASSWORD_SHA256, username)) return false;
    var value = wholeBest(best);
    var rows = readHighscores();
    var current = null;
    rows.forEach(function (row) {
      if (row.name === username) current = row;
    });
    if (current && value <= current.best) return false;
    if (current) current.best = value;
    else rows.push({ name: username, best: value });
    writeHighscores(rows);
    publishChange(function (next) {
      var found = false;
      next.highscores.forEach(function (row) {
        if (row.name !== username) return;
        found = true;
        if (value > row.best) row.best = value;
      });
      if (!found) next.highscores.push({ name: username, best: value });
      next.highscores = sortByName(next.highscores);
    });
    return true;
  }

  function highscoreRows(username) {
    var bestByName = {};
    readHighscores().forEach(function (row) {
      bestByName[row.name] = row.best;
    });
    Object.keys(PASSWORD_SHA256).forEach(function (name) {
      var saved = bestFromCatch(name);
      if (saved == null) return;
      if (!Object.prototype.hasOwnProperty.call(bestByName, name) || saved > bestByName[name]) {
        bestByName[name] = saved;
      }
    });
    if (
      username &&
      Object.prototype.hasOwnProperty.call(PASSWORD_SHA256, username) &&
      !Object.prototype.hasOwnProperty.call(bestByName, username)
    ) {
      bestByName[username] = 0;
    }
    var rows = Object.keys(bestByName).map(function (name) {
      return { name: name, best: bestByName[name] };
    });
    rows.sort(function (a, b) {
      if (b.best !== a.best) return b.best - a.best;
      if (a.name < b.name) return -1;
      if (a.name > b.name) return 1;
      return 0;
    });
    writeHighscores(rows);
    return rows;
  }

  function paintHighscores() {
    var username = currentUser();
    var rows = username ? highscoreRows(username) : [];
    [document.getElementById("catch-scores"), document.getElementById("home-scores")].forEach(function (block) {
      if (!block) return;
      var list = block.querySelector(".scores-list");
      if (!list) return;
      list.replaceChildren();
      if (!rows.length) {
        block.hidden = true;
        return;
      }
      block.hidden = false;
      rows.forEach(function (row, index) {
        var item = document.createElement("li");
        if (row.name === username) item.className = "is-you";
        var place = document.createElement("span");
        place.className = "scores-place";
        place.textContent = String(index + 1);
        var name = document.createElement("span");
        name.className = "scores-name";
        name.textContent = row.name;
        var best = document.createElement("span");
        best.className = "scores-best";
        best.textContent = String(row.best);
        var unit = document.createElement("span");
        unit.className = "visually-hidden";
        unit.textContent = " streak";
        best.appendChild(unit);
        item.appendChild(place);
        item.appendChild(name);
        item.appendChild(best);
        list.appendChild(item);
      });
    });
    paintAverage();
  }

  function sha256Hex(text) {
    var data = new TextEncoder().encode(text);
    return crypto.subtle.digest("SHA-256", data).then(function (buf) {
      return Array.from(new Uint8Array(buf)).map(function (byte) {
        return byte.toString(16).padStart(2, "0");
      }).join("");
    });
  }

  function claimLegacyScore(username) {
    try {
      if (localStorage.getItem(CATCH_CLAIMED_KEY)) return;
      var legacy = localStorage.getItem(CATCH_LEGACY_KEY);
      if (!legacy) return;
      localStorage.setItem(CATCH_CLAIMED_KEY, "1");
      if (!localStorage.getItem(catchStorageKey(username))) {
        localStorage.setItem(catchStorageKey(username), legacy);
      }
    } catch (err) {}
  }

  function showGateError(message) {
    var error = document.getElementById("gate-error");
    if (!error) return;
    if (!message) {
      error.hidden = true;
      error.textContent = "";
      return;
    }
    error.textContent = message;
    error.hidden = false;
  }

  function shieldSite(locked) {
    var nodes = document.body ? document.body.children : [];
    for (var i = 0; i < nodes.length; i++) {
      if (nodes[i].id === "gate") continue;
      if (locked) nodes[i].setAttribute("inert", "");
      else nodes[i].removeAttribute("inert");
    }
  }

  var gateForm = document.getElementById("gate-form");
  var gateUser = document.getElementById("gate-user");
  var gatePass = document.getElementById("gate-pass");
  var gateSubmit = document.getElementById("gate-submit");
  var signOut = document.getElementById("sign-out");
  var signingIn = false;

  if (gateForm) {
    gateForm.addEventListener("submit", function (event) {
      event.preventDefault();
      if (signingIn) return;
      var username = gateUser ? gateUser.value.trim() : "";
      var password = gatePass ? gatePass.value : "";
      if (gatePass) gatePass.value = "";
      showGateError("");
      var expected = Object.prototype.hasOwnProperty.call(PASSWORD_SHA256, username)
        ? PASSWORD_SHA256[username]
        : "";
      if (!window.crypto || !crypto.subtle || typeof TextEncoder !== "function") {
        showGateError("Sign-in could not be checked. Try again.");
        return;
      }
      signingIn = true;
      if (gateSubmit) gateSubmit.disabled = true;
      var accepted = false;
      sha256Hex(password).then(function (hash) {
        password = "";
        if (!expected || hash !== expected) {
          showGateError("That name and password do not match.");
          if (gatePass) gatePass.focus();
          return;
        }
        try {
          localStorage.setItem(SESSION_KEY, username);
          claimLegacyScore(username);
        } catch (err) {
          showGateError("Sign-in could not be saved in this browser.");
          return;
        }
        accepted = true;
        location.reload();
      }).catch(function () {
        password = "";
        showGateError("Sign-in could not be checked. Try again.");
      }).then(function () {
        if (accepted) return;
        signingIn = false;
        if (gateSubmit) gateSubmit.disabled = false;
      });
    });
  }

  if (signOut) {
    signOut.addEventListener("click", function () {
      try { localStorage.removeItem(SESSION_KEY); } catch (err) {}
      location.reload();
    });
  }

  shieldSite(!currentUser());
  if (!currentUser() && gateUser) gateUser.focus();

  var TZ = "Europe/Sarajevo";
  var YEAR = 2026;
  var FIRST_DAY = 5;
  var LAST_DAY = 30;
  var UNLOCK_HOUR = 8;
  var MAGIC_DAY = YEAR + "-12-25";
  var STORAGE_KEY = "sunny-advent-opened";

  var dates = [];
  for (var day = FIRST_DAY; day <= LAST_DAY; day += 1) {
    dates.push(YEAR + "-12-" + String(day).padStart(2, "0"));
  }

  var doorsRoot = document.getElementById("doors");
  var statusEl = document.getElementById("status");
  var previewEl = document.getElementById("preview-banner");
  var toastEl = document.getElementById("toast");
  var dialog = document.getElementById("recipe");
  var buttons = new Map();
  var toastTimer = 0;
  var previewLabel = "";

  function timeZoneOffsetMs(date) {
    var dtf = new Intl.DateTimeFormat("en-US", {
      timeZone: TZ,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    var parts = {};
    dtf.formatToParts(date).forEach(function (part) {
      if (part.type !== "literal") parts[part.type] = part.value;
    });
    var asUTC = Date.UTC(
      Number(parts.year),
      Number(parts.month) - 1,
      Number(parts.day),
      Number(parts.hour) % 24,
      Number(parts.minute),
      Number(parts.second)
    );
    return asUTC - date.getTime();
  }

  function zonedDateTime(isoDate, hour, minute) {
    var bits = isoDate.split("-").map(Number);
    var utcGuess = Date.UTC(bits[0], bits[1] - 1, bits[2], hour, minute || 0, 0);
    var offset = timeZoneOffsetMs(new Date(utcGuess));
    var result = utcGuess - offset;
    var corrected = timeZoneOffsetMs(new Date(result));
    if (corrected !== offset) result = utcGuess - corrected;
    return new Date(result);
  }

  function localISO(date) {
    var parts = {};
    new Intl.DateTimeFormat("en-CA", {
      timeZone: TZ,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    })
      .formatToParts(date)
      .forEach(function (part) {
        if (part.type !== "literal") parts[part.type] = part.value;
      });
    return parts.year + "-" + parts.month + "-" + parts.day;
  }

  function formatWhen(iso) {
    return new Intl.DateTimeFormat("en-GB", {
      timeZone: TZ,
      weekday: "long",
      day: "numeric",
      month: "long",
    }).format(zonedDateTime(iso, 12));
  }

  function unit(value, word) {
    return value + " " + (value === 1 ? word : word + "s");
  }

  function formatDistance(ms) {
    var totalSeconds = Math.max(0, Math.floor(ms / 1000));
    var days = Math.floor(totalSeconds / 86400);
    var hours = Math.floor((totalSeconds % 86400) / 3600);
    var minutes = Math.floor((totalSeconds % 3600) / 60);
    var seconds = totalSeconds % 60;
    return (
      unit(days, "day") +
      ", " +
      unit(hours, "hour") +
      ", " +
      unit(minutes, "minute") +
      " and " +
      unit(seconds, "second")
    );
  }

  function isISODate(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    var bits = value.split("-").map(Number);
    var check = new Date(Date.UTC(bits[0], bits[1] - 1, bits[2]));
    return (
      check.getUTCFullYear() === bits[0] &&
      check.getUTCMonth() === bits[1] - 1 &&
      check.getUTCDate() === bits[2]
    );
  }

  function getNow() {
    var params = new URLSearchParams(window.location.search);
    var preview = params.get("preview");
    if (preview === "open") {
      previewLabel = "Previewing the finished calendar, as if it were midday on 30 December. Send Sunny the link without this preview.";
      return zonedDateTime(YEAR + "-12-30", 12);
    }
    if (preview && isISODate(preview)) {
      previewLabel = "Previewing " + formatWhen(preview) + " at midday. Send Sunny the link without this preview.";
      return zonedDateTime(preview, 12);
    }
    previewLabel = "";
    return new Date();
  }

  function recipeFor(date) {
    var all = window.RECIPES || {};
    var recipe = all[date];
    if (!recipe || typeof recipe.title !== "string" || !recipe.title.trim()) return null;
    return recipe;
  }

  function readOpened() {
    try {
      var stored = JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");
      return new Set(Array.isArray(stored) ? stored : []);
    } catch (error) {
      return new Set();
    }
  }

  function markOpened(date) {
    var opened = readOpened();
    opened.add(date);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(Array.from(opened)));
    } catch (error) {
      /* private mode can refuse storage; the door still opens */
    }
  }

  function doorState(date, now, opened) {
    var unlockAt = zonedDateTime(date, UNLOCK_HOUR);
    var today = localISO(now);
    var unlocked = now.getTime() >= unlockAt.getTime();
    var ready = Boolean(recipeFor(date));
    var read = opened.has(date) && ready;
    var label = "Locked";
    if (!unlocked && date === today) label = "At 8";
    else if (unlocked && !ready) label = "Soon";
    else if (unlocked && read) label = "Opened";
    else if (unlocked) label = "Open";
    return {
      unlocked: unlocked,
      ready: ready,
      read: read,
      today: date === today,
      label: label,
      unlockAt: unlockAt,
    };
  }

  function statusMessage(now) {
    var firstUnlock = zonedDateTime(dates[0], UNLOCK_HOUR);
    var lastUnlock = zonedDateTime(dates[dates.length - 1], UNLOCK_HOUR);
    if (now.getTime() < firstUnlock.getTime()) {
      return (
        "The first door opens on " +
        formatWhen(dates[0]) +
        " at 8:00 — " +
        formatDistance(firstUnlock.getTime() - now.getTime()) +
        " from now."
      );
    }
    if (now.getTime() >= lastUnlock.getTime() && localISO(now) > dates[dates.length - 1]) {
      return "The calendar is complete. Every door stays open.";
    }
    var today = localISO(now);
    if (dates.indexOf(today) !== -1) {
      var unlockAt = zonedDateTime(today, UNLOCK_HOUR);
      if (now.getTime() < unlockAt.getTime()) {
        return "Today’s door opens in " + formatDistance(unlockAt.getTime() - now.getTime()) + ".";
      }
      var todayRecipe = recipeFor(today);
      if (todayRecipe && todayRecipe.pause) {
        var pauseLine = todayRecipe.title.trim();
        var paused = pauseLine.charAt(0).toUpperCase() + pauseLine.slice(1);
        return /[.!?]$/.test(paused) ? paused : paused + ".";
      }
      if (todayRecipe) return "Today’s meal is on the table.";
      return "Today’s door is open. The recipe is on its way.";
    }
    if (now.getTime() >= lastUnlock.getTime()) return "The calendar is complete. Every door stays open.";
    return "A new door opens every morning at 8:00.";
  }

  function paint() {
    var now = getNow();
    var opened = readOpened();
    var today = localISO(now);
    statusEl.textContent = statusMessage(now);
    previewEl.hidden = !previewLabel;
    previewEl.textContent = previewLabel;

    buttons.forEach(function (button, date) {
      var state = doorState(date, now, opened);
      button.classList.toggle("is-locked", !state.unlocked);
      button.classList.toggle("is-today", state.today);
      button.classList.toggle("is-ready", state.unlocked && state.ready && !state.read && date === today);
      button.classList.toggle("is-openable", state.unlocked && !state.read);
      button.classList.toggle("is-read", state.read);
      button.querySelector(".door-state").textContent = state.label;
      var name = formatWhen(date);
      var theme = date === MAGIC_DAY ? ", Harry Potter Christmas" : "";
      var dayRecipe = recipeFor(date);
      var detail = state.unlocked
        ? dayRecipe && dayRecipe.pause
          ? " " + dayRecipe.title.trim() + "."
          : state.ready
            ? " Open the recipe."
            : " The recipe is on its way."
        : " Opens at 8:00.";
      button.setAttribute("aria-label", name + theme + ". " + state.label + "." + detail);
    });
  }

  function showToast(message) {
    toastEl.textContent = message;
    toastEl.hidden = false;
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(function () {
      toastEl.hidden = true;
    }, 3400);
  }

  function svgEl(tag) {
    return document.createElementNS("http://www.w3.org/2000/svg", tag);
  }

  function glassesIcon() {
    var svg = svgEl("svg");
    svg.setAttribute("viewBox", "0 0 72 30");
    svg.setAttribute("class", "glasses");
    svg.setAttribute("aria-hidden", "true");
    ["16", "56"].forEach(function (cx) {
      var lens = svgEl("circle");
      lens.setAttribute("cx", cx);
      lens.setAttribute("cy", "16");
      lens.setAttribute("r", "9");
      lens.setAttribute("fill", "none");
      lens.setAttribute("stroke", "currentColor");
      lens.setAttribute("stroke-width", "2.6");
      svg.appendChild(lens);
    });
    var bridge = svgEl("path");
    bridge.setAttribute("d", "M25 14 Q36 7 47 14");
    bridge.setAttribute("fill", "none");
    bridge.setAttribute("stroke", "currentColor");
    bridge.setAttribute("stroke-width", "2.4");
    bridge.setAttribute("stroke-linecap", "round");
    svg.appendChild(bridge);
    return svg;
  }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function asList(value) {
    if (!Array.isArray(value)) return [];
    return value
      .map(function (item) {
        return String(item).trim();
      })
      .filter(Boolean);
  }

  function readRatings() {
    return board.ratings;
  }

  function ratingFor(date, username) {
    var day = readRatings()[date];
    if (!day || typeof day !== "object") return null;
    if (!Object.prototype.hasOwnProperty.call(day, username)) return null;
    var score = Number(day[username]);
    if (!isFinite(score)) return null;
    score = Math.round(score);
    if (score < 0 || score > 10) return null;
    return score;
  }

  function saveRating(date, username, score) {
    if (!knownUser(username)) return;
    score = cleanScore(score);
    if (score == null || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return;
    if (!board.ratings[date]) board.ratings[date] = {};
    board.ratings[date][username] = score;
    cacheBoard(board);
    paintAverage();
    publishChange(function (next) {
      if (!next.ratings[date]) next.ratings[date] = {};
      next.ratings[date][username] = score;
    });
  }

  function reviewStats() {
    var byName = {};
    Object.keys(PASSWORD_SHA256).forEach(function (name) {
      byName[name] = { total: 0, count: 0 };
    });
    var total = 0;
    var count = 0;
    Object.keys(board.ratings).forEach(function (date) {
      var day = board.ratings[date];
      if (!day || typeof day !== "object") return;
      Object.keys(PASSWORD_SHA256).forEach(function (name) {
        if (!Object.prototype.hasOwnProperty.call(day, name)) return;
        var score = cleanScore(day[name]);
        if (score == null) return;
        byName[name].total += score;
        byName[name].count += 1;
        total += score;
        count += 1;
      });
    });
    var people = {};
    Object.keys(byName).forEach(function (name) {
      people[name] = byName[name].count ? byName[name].total / byName[name].count : null;
    });
    return {
      people: people,
      together: count ? total / count : null,
      count: count
    };
  }

  function formatAverage(value) {
    if (value == null) return "—";
    return String(Math.round((value + Number.EPSILON) * 10) / 10);
  }

  function paintAverage() {
    var stats = reviewStats();
    var block = document.getElementById("home-averages");
    if (!block) return;
    var you = currentUser();
    block.hidden = !stats.count;
    block.querySelectorAll("li").forEach(function (row) {
      var who = row.dataset.who;
      var value = who === "together" ? stats.together : stats.people[who];
      var figure = row.querySelector(".average-score");
      if (figure) figure.textContent = formatAverage(value);
      row.classList.toggle("is-you", who === you);
    });
    var parts = [];
    Object.keys(PASSWORD_SHA256).forEach(function (name) {
      parts.push(name + " " + formatAverage(stats.people[name]));
    });
    parts.push("together " + formatAverage(stats.together));
    block.setAttribute("aria-label", "Average scores. " + parts.join(", "));
  }

  function refreshRates() {
    document.querySelectorAll(".rate").forEach(function (block) {
      var date = block.dataset.date;
      var name = block.dataset.user;
      if (!date || !name) return;
      var score = ratingFor(date, name);
      var figure = block.querySelector(".rate-score");
      if (figure) figure.textContent = score == null ? "—" : String(score);
      var track = block.querySelector(".rate-track");
      if (track) paintRateTrack(track, score);
      block.querySelectorAll("input[type=radio]").forEach(function (input) {
        input.checked = score != null && Number(input.value) === score;
      });
      if (block.classList.contains("rate--locked")) {
        block.setAttribute(
          "aria-label",
          score == null ? name + " has not rated this yet" : name + " rated this " + score + " out of 10"
        );
      }
    });
    paintAverage();
  }

  function paintRateTrack(track, score) {
    track.querySelectorAll(".rate-step").forEach(function (step) {
      var n = Number(step.dataset.value);
      step.classList.toggle("is-on", score != null && n <= score);
    });
  }

  function buildRate(date, name, title, editable) {
    var score = ratingFor(date, name);
    var block = el("div", editable ? "rate" : "rate rate--locked");
    block.dataset.date = date;
    block.dataset.user = name;
    var head = el("div", "rate-head");
    var who = el("span", "rate-name", name);
    if (editable) who.appendChild(el("span", "rate-you", "You"));
    head.appendChild(who);
    var figure = el("span", "rate-score", score == null ? "—" : String(score));
    head.appendChild(figure);
    block.appendChild(head);

    var track = el("div", "rate-track");
    if (editable) {
      track.setAttribute("role", "radiogroup");
      track.setAttribute("aria-label", "Rate " + title + " from 0 to 10");
    } else {
      track.setAttribute("aria-hidden", "true");
      block.setAttribute(
        "aria-label",
        score == null ? name + " has not rated this yet" : name + " rated this " + score + " out of 10"
      );
    }

    for (var n = 0; n <= 10; n += 1) {
      var step = el(editable ? "label" : "span", "rate-step");
      step.dataset.value = String(n);
      if (editable) {
        var input = document.createElement("input");
        input.type = "radio";
        input.name = "rate-" + date;
        input.value = String(n);
        input.setAttribute("aria-label", String(n));
        if (score === n) input.checked = true;
        input.addEventListener("change", function () {
          var picked = Number(this.value);
          saveRating(date, name, picked);
          figure.textContent = String(picked);
          paintRateTrack(track, picked);
        });
        step.appendChild(input);
      } else {
        step.appendChild(el("span", "rate-fill"));
      }
      track.appendChild(step);
    }
    paintRateTrack(track, score);
    block.appendChild(track);

    var scale = el("div", "rate-scale");
    scale.setAttribute("aria-hidden", "true");
    scale.appendChild(el("span", "", "0"));
    scale.appendChild(el("span", "", "10"));
    block.appendChild(scale);
    return block;
  }

  function appendRating(card, date, title) {
    var username = currentUser();
    var box = el("section", "ratings");
    box.appendChild(el("h3", "section-label", "Rating"));
    if (username) box.appendChild(buildRate(date, username, title, true));
    Object.keys(PASSWORD_SHA256).forEach(function (name) {
      if (name === username) return;
      box.appendChild(buildRate(date, name, title, false));
    });
    card.appendChild(box);
  }

  function safeImage(src) {
    if (typeof src !== "string") return "";
    var trimmed = src.trim();
    if (/^https:\/\/\S+$/i.test(trimmed)) return trimmed;
    if (/^(?:\.\/|\/)?[A-Za-z0-9][A-Za-z0-9./_-]*$/.test(trimmed)) return trimmed;
    return "";
  }

  function youtubeEmbed(src) {
    if (typeof src !== "string") return "";
    var match = src.trim().match(
      /^https:\/\/(?:www\.)?(?:youtube\.com\/(?:shorts\/|embed\/|watch\?v=)|youtu\.be\/)([A-Za-z0-9_-]{11})(?:[?&#/].*)?$/i
    );
    return match ? "https://www.youtube.com/embed/" + match[1] : "";
  }

  function recipePictures(recipe) {
    var pictures = [];
    function add(src, alt) {
      var safe = safeImage(src);
      if (safe) pictures.push({ src: safe, alt: typeof alt === "string" ? alt.trim() : "" });
    }
    if (Array.isArray(recipe.images)) {
      recipe.images.forEach(function (item) {
        if (typeof item === "string") add(item, "");
        else if (item && typeof item === "object") add(item.src, item.alt);
      });
    }
    if (!pictures.length) add(recipe.image, recipe.imageAlt);
    return pictures;
  }

  function fillDialog(date) {
    var magic = date === MAGIC_DAY;
    var recipe = recipeFor(date);
    dialog.classList.toggle("sheet--magic", magic);
    document.body.classList.toggle("is-magic", magic);
    dialog.replaceChildren();

    var card = el("article", magic ? "card card--magic" : "card");
    var top = el("div", "card-top");
    top.appendChild(el("p", "kicker", formatWhen(date)));
    var close = el("button", "close", "Close");
    close.type = "button";
    close.addEventListener("click", function () {
      dialog.close();
    });
    top.appendChild(close);
    card.appendChild(top);

    if (magic) {
      var candles = el("div", "candles");
      candles.setAttribute("aria-hidden", "true");
      for (var i = 0; i < 5; i += 1) candles.appendChild(document.createElement("i"));
      card.appendChild(candles);
      card.appendChild(el("p", "magic-kicker", "A Harry Potter Christmas"));
    }

    var title = el("h2", "recipe-title");
    title.id = "recipe-title";
    card.appendChild(title);

    if (!recipe) {
      title.textContent = magic ? "The feast is still in the kitchen" : "Still on the stove";
      card.appendChild(
        el(
          "p",
          "pending",
          magic
            ? "The candles are already lit. The recipe will be set down here as soon as it’s ready."
            : "This door is open. The meal is still being written down, and it will be here as soon as it’s ready."
        )
      );
      dialog.appendChild(card);
      return;
    }

    title.textContent = recipe.title.trim();

    if (typeof recipe.note === "string" && recipe.note.trim()) {
      card.appendChild(el("p", "note", recipe.note.trim()));
    }

    recipePictures(recipe).forEach(function (picture) {
      var image = el("img", "recipe-photo");
      image.src = picture.src;
      image.alt = picture.alt || recipe.title.trim();
      image.addEventListener("error", function () {
        image.remove();
      });
      card.appendChild(image);
    });

    var embed = youtubeEmbed(recipe.video);
    if (embed) {
      var frame = el("iframe", "recipe-video");
      frame.src = embed;
      frame.title = recipe.title.trim();
      frame.setAttribute(
        "allow",
        "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
      );
      frame.setAttribute("allowfullscreen", "");
      frame.setAttribute("referrerpolicy", "strict-origin-when-cross-origin");
      card.appendChild(frame);
    }

    if (recipe.pause) {
      dialog.appendChild(card);
      return;
    }

    appendRating(card, date, recipe.title.trim());

    var serves = typeof recipe.serves === "string" ? recipe.serves.trim() : "";
    var time = typeof recipe.time === "string" ? recipe.time.trim() : "";
    if (serves || time) {
      var meta = el("p", "meta");
      if (serves) meta.appendChild(el("span", "pill", "Serves " + serves));
      if (time) meta.appendChild(el("span", "pill", time));
      card.appendChild(meta);
    }

    var ingredients = asList(recipe.ingredients);
    if (ingredients.length) {
      card.appendChild(el("h3", "section-label", "Ingredients"));
      var list = el("ul", "ingredients");
      ingredients.forEach(function (item) {
        var li = el("li");
        li.appendChild(el("span", magic ? "marker marker--star" : "marker", magic ? "✦" : ""));
        li.appendChild(el("span", "", item));
        list.appendChild(li);
      });
      card.appendChild(list);
    }

    var steps = asList(recipe.steps);
    if (steps.length) {
      card.appendChild(el("h3", "section-label", "Method"));
      var stepsList = el("ol", "steps");
      steps.forEach(function (step, index) {
        var li = el("li");
        li.appendChild(el("span", "num", String(index + 1)));
        li.appendChild(el("span", "", step));
        stepsList.appendChild(li);
      });
      card.appendChild(stepsList);
    }

    if (magic) {
      card.appendChild(el("p", "magic-close", "The longest table is set. Eat while the candles last."));
    }

    dialog.appendChild(card);
  }

  function openDoor(date, button) {
    var now = getNow();
    var state = doorState(date, now, readOpened());
    if (!state.unlocked) {
      button.classList.remove("is-shaking");
      void button.offsetWidth;
      button.classList.add("is-shaking");
      var when = formatWhen(date);
      showToast(
        date === localISO(now)
          ? "Today’s meal is set out at 8:00."
          : "This door opens on " + when + " at 8:00."
      );
      return;
    }
    if (state.ready) markOpened(date);
    fillDialog(date);
    paint();
    pullBoard();
    if (typeof dialog.showModal === "function") dialog.showModal();
    else dialog.setAttribute("open", "");
  }

  function buildDoors() {
    dates.forEach(function (date) {
      var item = el("li");
      var button = el("button", "door");
      button.type = "button";
      button.dataset.date = date;
      button.setAttribute("aria-haspopup", "dialog");
      button.setAttribute("aria-controls", "recipe");
      if (date === MAGIC_DAY) button.classList.add("door--magic");

      var panel = el("span", "door-panel");
      var dayNum = el("span", "door-day", String(Number(date.slice(-2))));
      var hiddenMonth = el("span", "visually-hidden", " December");
      panel.appendChild(dayNum);
      panel.appendChild(hiddenMonth);

      if (date === MAGIC_DAY) {
        panel.appendChild(glassesIcon());
        var theme = el("span", "door-theme", "Harry Potter");
        theme.setAttribute("aria-hidden", "true");
        panel.appendChild(theme);
        /* Harry P draws the book-cover letters from these characters. See fonts/harryp-readme.txt. */
        if (document.fonts && document.fonts.load) {
          document.fonts.load('16px "Harry P"').then(function (loaded) {
            if (loaded && loaded.length) theme.textContent = "Har\u00A1y Pot\u00A4e\u00A5";
          });
        }
      }

      panel.appendChild(el("span", "door-state", ""));
      button.appendChild(panel);
      button.addEventListener("click", function () {
        openDoor(date, button);
      });
      button.addEventListener("animationend", function () {
        button.classList.remove("is-shaking");
      });
      item.appendChild(button);
      doorsRoot.appendChild(item);
      buttons.set(date, button);
    });
  }

  var waiting = document.getElementById("waiting");
  var waitTab = document.getElementById("wait-tab");
  var waitingDismissed = false;
  var waitingReached = false;
  var waitingStart = window.scrollY;

  dialog.addEventListener("click", function (event) {
    if (event.target === dialog) dialog.close();
  });
  dialog.addEventListener("close", function () {
    document.body.classList.remove("is-magic");
  });

  if (waiting) {
    waiting.addEventListener("click", function (event) {
      if (event.target === waiting) waiting.close();
    });
    waiting.addEventListener("close", function () {
      waitingDismissed = true;
    });
    var waitingClose = document.getElementById("waiting-close");
    if (waitingClose) {
      waitingClose.addEventListener("click", function () {
        waiting.close();
      });
    }
  }

  if (waitTab) {
    waitTab.addEventListener("click", function () {
      if (!waiting || typeof waiting.showModal !== "function") return;
      if (!stillWaitingFor(getNow())) return;
      if (!waiting.open) waiting.showModal();
    });
  }

  function stillWaitingFor(now) {
    return now.getTime() < zonedDateTime(dates[0], UNLOCK_HOUR).getTime();
  }

  function reachedMiddle() {
    var scrolling = document.scrollingElement || document.documentElement;
    var maxScroll = scrolling.scrollHeight - window.innerHeight;
    if (maxScroll <= 0) return false;
    return scrolling.scrollTop >= maxScroll * 0.5;
  }

  function syncWaiting(now) {
    if (!currentUser()) {
      if (waitTab) waitTab.hidden = true;
      if (waiting && waiting.open) waiting.close();
      return;
    }
    var still = stillWaitingFor(now);
    if (waitTab) waitTab.hidden = !still;
    if (!waiting) return;
    if (!still && waiting.open) waiting.close();
  }

  function onWaitingScroll() {
    if (!currentUser()) return;
    if (!waiting || waitingDismissed || waitingReached) return;
    if (typeof waiting.showModal !== "function") return;
    if (!stillWaitingFor(getNow())) return;
    var scrolling = document.scrollingElement || document.documentElement;
    if (Math.abs(scrolling.scrollTop - waitingStart) < 12) return;
    if (!reachedMiddle()) return;
    try {
      waiting.showModal();
      waitingReached = true;
    } catch (err) {}
  }

  window.addEventListener("scroll", onWaitingScroll, { passive: true });

  var loader = document.getElementById("loader");
  var loaderTitle = document.querySelector(".loader-title");
  var loaderCount = document.getElementById("loader-count");
  var loaderWhen = document.getElementById("loader-when");
  var loaderGone = !loader || loader.hidden;

  function endLoader() {
    if (loaderGone) return;
    loaderGone = true;
    if (window.leaveLoader) window.leaveLoader();
    else if (loader) loader.hidden = true;
  }

  function paintLoader(now) {
    if (loaderGone || !loader || loader.hidden) return;
    var firstUnlock = zonedDateTime(dates[0], UNLOCK_HOUR);
    var waiting = now.getTime() < firstUnlock.getTime();
    if (loaderTitle) loaderTitle.hidden = !waiting;
    if (loaderCount) loaderCount.hidden = !waiting;
    if (loaderWhen) loaderWhen.hidden = !waiting;
    if (!waiting) return;
    loaderWhen.textContent = formatWhen(dates[0]) + " at 8:00";
    loaderCount.textContent = formatDistance(firstUnlock.getTime() - now.getTime());
  }

  var player = currentUser();
  if (player) claimLegacyScore(player);
  board = boardFromLocal();

  function startCatch(player) {
    var field = document.getElementById("catch-field");
    var cat = document.getElementById("catch-cat");
    var scoreEl = document.getElementById("catch-now");
    var bestEl = document.getElementById("catch-best");
    if (!field || !cat || !loader) return;
    catchStarted = true;

    function loadSave() {
      return cleanCatch(board.catch[player]) || { best: 0, score: 0, lives: 9 };
    }

    var saved = loadSave();
    var score = saved.score;
    var best = saved.best;
    var balls = [];
    var last = 0;
    var spawnIn = 500;
    var running = true;

    var catchSend = 0;

    function remember() {
      if (typeof lives !== "number") return;
      var saved = {
        best: best,
        score: score,
        lives: Math.max(0, Math.min(9, lives))
      };
      board.catch[player] = saved;
      try {
        localStorage.setItem(catchStorageKey(player), JSON.stringify(saved));
      } catch (err) {}
      window.clearTimeout(catchSend);
      catchSend = window.setTimeout(function () {
        publishChange(function (next) {
          next.catch[player] = saved;
        });
      }, 500);
    }

    function showScore() {
      if (scoreEl) scoreEl.textContent = String(score);
      if (bestEl) bestEl.textContent = String(best);
      if (typeof lives === "number") remember();
    }

    function slideCat(clientX) {
      var rect = field.getBoundingClientRect();
      var local = clientX - rect.left;
      var half = cat.offsetWidth / 2;
      var next = Math.max(half, Math.min(rect.width - half, local));
      cat.style.left = next + "px";
    }

    function burst(el) {
      var fieldRect = field.getBoundingClientRect();
      var rect = el.getBoundingClientRect();
      var cx = rect.left + rect.width / 2 - fieldRect.left;
      var cy = rect.top + rect.height / 2 - fieldRect.top;
      var gold = el.classList.contains("bauble--gold");
      for (var i = 0; i < 7; i++) {
        var bit = document.createElement("span");
        bit.className = "bauble-bit" + (gold ? " bauble-bit--gold" : "");
        bit.setAttribute("aria-hidden", "true");
        bit.style.left = cx + "px";
        bit.style.top = cy + "px";
        var angle = (Math.PI * 2 * i) / 7 + Math.random() * 0.4;
        var dist = 28 + Math.random() * 22;
        bit.style.setProperty("--dx", (Math.cos(angle) * dist) + "px");
        bit.style.setProperty("--dy", (Math.sin(angle) * dist) + "px");
        field.appendChild(bit);
        window.setTimeout(function (node) { node.remove(); }, 360, bit);
      }
    }

    function pop(ball) {
      if (!ball.el || ball.popping) return;
      ball.popping = true;
      score += 1;
      if (score > best) best = score;
      showScore();
      if (rememberBest(player, best)) paintHighscores();
      cat.classList.remove("is-swat");
      void cat.offsetWidth;
      cat.classList.add("is-swat");
      var el = ball.el;
      el.classList.add("is-pop");
      el.disabled = true;
      burst(el);
      window.setTimeout(function () {
        if (el.parentNode) el.remove();
        ball.el = null;
      }, 280);
    }

    var livesEl = document.getElementById("catch-lives");
    var overEl = document.getElementById("catch-over");
    var againEl = document.getElementById("catch-again");
    var lives = saved.lives;
    var hurtUntil = 0;
    var over = false;
    var bugs = [];
    var bugIn = 1600;
    if (lives <= 0) {
      lives = 0;
      over = true;
      running = false;
      if (overEl) overEl.hidden = false;
    }
    showScore();
    showLives();

    function showLives() {
      if (!livesEl) return;
      var marks = livesEl.querySelectorAll("i");
      for (var i = 0; i < marks.length; i++) marks[i].classList.toggle("is-lost", i >= lives);
      var left = Math.max(0, lives);
      livesEl.setAttribute("aria-label", left + (left === 1 ? " life left" : " lives left"));
      remember();
    }

    function clearActors() {
      balls.forEach(function (ball) {
        if (ball.el) ball.el.remove();
        ball.el = null;
      });
      bugs.forEach(function (bug) {
        if (bug.el) bug.el.remove();
        bug.el = null;
      });
      balls = [];
      bugs = [];
      field.querySelectorAll(".bauble-bit, .stink-bit").forEach(function (bit) { bit.remove(); });
    }

    function gameOver() {
      over = true;
      running = false;
      clearActors();
      if (overEl) overEl.hidden = false;
    }

    function replay() {
      over = false;
      running = true;
      lives = 9;
      score = 0;
      hurtUntil = 0;
      spawnIn = 500;
      bugIn = 1600;
      last = 0;
      showLives();
      showScore();
      cat.classList.remove("is-reek");
      cat.classList.remove("is-swat");
      if (overEl) overEl.hidden = true;
      window.requestAnimationFrame(frame);
    }

    if (againEl) againEl.addEventListener("click", replay);

    function pace() {
      return {
        bubbleVy: Math.min(380, 100 + score * 18),
        bugVy: Math.min(320, 78 + score * 16),
        drift: Math.min(110, 12 + score * 9),
        bubbleGap: Math.max(240, 980 - score * 55),
        bugGap: Math.max(620, 3400 - score * 240),
        maxBubbles: Math.min(6, 3 + Math.floor(score / 3)),
        maxBugs: score >= 6 ? 2 : 1
      };
    }

    function overlaps(el, inset) {
      if (!el) return false;
      var catRect = cat.getBoundingClientRect();
      var rect = el.getBoundingClientRect();
      var bx = rect.left + rect.width / 2;
      var by = rect.top + rect.height / 2;
      var shrink = catRect.width * inset;
      return bx >= catRect.left + shrink && bx <= catRect.right - shrink
        && by >= catRect.top + 10 && by <= catRect.bottom - 8;
    }

    function openX(width) {
      var room = Math.max(20, field.clientWidth - width - 8);
      var x = 8 + Math.random() * room;
      for (var tries = 0; tries < 6; tries++) {
        var guess = 8 + Math.random() * room;
        var crowded = false;
        balls.forEach(function (ball) {
          if (ball.el && ball.y < 90 && Math.abs(ball.x - guess) < 62) crowded = true;
        });
        bugs.forEach(function (bug) {
          if (bug.el && bug.y < 90 && Math.abs(bug.x - guess) < 62) crowded = true;
        });
        if (!crowded) return guess;
        x = guess;
      }
      return x;
    }

    function puff(el) {
      var fieldRect = field.getBoundingClientRect();
      var rect = el.getBoundingClientRect();
      var cx = rect.left + rect.width / 2 - fieldRect.left;
      var cy = rect.top + rect.height / 2 - fieldRect.top;
      for (var i = 0; i < 6; i++) {
        var bit = document.createElement("span");
        bit.className = "stink-bit";
        bit.setAttribute("aria-hidden", "true");
        bit.style.left = cx + "px";
        bit.style.top = cy + "px";
        var angle = (Math.PI * 2 * i) / 6;
        var dist = 22 + Math.random() * 18;
        bit.style.setProperty("--dx", (Math.cos(angle) * dist) + "px");
        bit.style.setProperty("--dy", (Math.sin(angle) * dist - 10) + "px");
        field.appendChild(bit);
        window.setTimeout(function (node) { node.remove(); }, 420, bit);
      }
    }

    function sting(bug) {
      if (!bug.el || bug.gone || over) return;
      bug.gone = true;
      var bugRect = bug.el.getBoundingClientRect();
      var catRect = cat.getBoundingClientRect();
      var center = catRect.left + catRect.width / 2;
      var dir = (bugRect.left + bugRect.width / 2) < center ? 1 : -1;
      slideCat(center + dir * 130);
      var el = bug.el;
      el.classList.add("is-stink");
      el.disabled = true;
      puff(el);
      var now = performance.now();
      if (now >= hurtUntil) {
        hurtUntil = now + 700;
        lives -= 1;
        showLives();
        cat.classList.remove("is-reek");
        void cat.offsetWidth;
        cat.classList.add("is-reek");
        if (lives <= 0) gameOver();
      }
      window.setTimeout(function () {
        if (el.parentNode) el.remove();
        bug.el = null;
        if (!over) cat.classList.remove("is-reek");
      }, 340);
    }

    function spawn() {
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "bauble" + (Math.random() > 0.45 ? " bauble--gold" : "");
      btn.setAttribute("aria-label", "Catch bubble");
      var x = openX(52);
      btn.style.left = x + "px";
      btn.style.top = "-56px";
      var ball = { el: btn, x: x, y: -56, vy: pace().bubbleVy };
      btn.addEventListener("pointerdown", function (event) {
        event.preventDefault();
        event.stopPropagation();
        slideCat(event.clientX);
      });
      field.appendChild(btn);
      balls.push(ball);
    }

    function spawnBug() {
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "stinkbug";
      btn.setAttribute("aria-label", "Stink bug. Avoid.");
      btn.innerHTML = '<svg viewBox="0 0 68 52" aria-hidden="true">'
        + '<path d="M30 16C22 6 24 1 30 0M38 16C46 6 44 1 38 0" fill="none" stroke="#2c2416" stroke-width="1.6" stroke-linecap="round"/>'
        + '<path d="M18 26c-12 1-16 8-12 13M16 32c-14 4-14 12-6 14M50 26c12 1 16 8 12 13M52 32c14 4 14 12 6 14M24 38c-10 6-9 13-2 15M44 38c10 6 9 13 2 15" fill="none" stroke="#3a2e16" stroke-width="1.8" stroke-linecap="round"/>'
        + '<path d="M34 12c12 0 20 7 22 16 2 11-5 18-14 20-7 1-16 1-22 0C10 46 4 38 6 28 8 18 20 12 34 12z" fill="#6d7c32"/>'
        + '<path d="M34 18c8 1 14 5 16 11-10 2-22 2-32 0 2-7 8-12 16-11z" fill="#96a448"/>'
        + '<path d="M34 18l10 10-10 16-10-10z" fill="#556428"/>'
        + '<path d="M16 30h36" fill="none" stroke="#3f4a1c" stroke-width="1.2" opacity="0.7"/>'
        + '<circle cx="24" cy="31" r="1.5" fill="#31400f"/><circle cx="44" cy="30" r="1.4" fill="#31400f"/>'
        + '<circle cx="28" cy="37" r="1.3" fill="#31400f"/><circle cx="41" cy="36" r="1.2" fill="#31400f"/>'
        + '<ellipse cx="34" cy="16" rx="6.2" ry="4" fill="#5c692c"/>'
        + '<circle cx="31.2" cy="15.4" r="1" fill="#16110c"/><circle cx="36.8" cy="15.4" r="1" fill="#16110c"/>'
        + '</svg>';
      var x = openX(58);
      btn.style.left = x + "px";
      btn.style.top = "-52px";
      var bug = {
        el: btn,
        x: x,
        y: -52,
        vy: pace().bugVy,
        vx: (Math.random() < 0.5 ? -1 : 1) * pace().drift
      };
      btn.addEventListener("pointerdown", function (event) {
        event.preventDefault();
        event.stopPropagation();
      });
      field.appendChild(btn);
      bugs.push(bug);
    }

    field.addEventListener("pointerdown", function (event) {
      if (over) return;
      if (event.target.closest && (event.target.closest(".bauble") || event.target.closest(".stinkbug") || event.target.closest(".catch-over"))) return;
      slideCat(event.clientX);
    });

    function frame(now) {
      if (!running || over || loader.hidden) return;
      var dt = last ? Math.min(0.034, (now - last) / 1000) : 0;
      last = now;
      var step = pace();
      spawnIn -= dt * 1000;
      bugIn -= dt * 1000;
      var alive = 0;
      balls.forEach(function (ball) { if (ball.el) alive += 1; });
      if (spawnIn <= 0 && alive < step.maxBubbles) {
        spawn();
        spawnIn = step.bubbleGap;
      }
      var bugsAlive = 0;
      bugs.forEach(function (bug) { if (bug.el) bugsAlive += 1; });
      if (bugIn <= 0 && bugsAlive < step.maxBugs) {
        spawnBug();
        bugIn = step.bugGap;
      }
      var floor = field.clientHeight - 28;
      var stung = false;
      var maxX = Math.max(8, field.clientWidth - 62);
      bugs.forEach(function (bug) {
        if (!bug.el || bug.gone) return;
        bug.vy = step.bugVy;
        bug.vx = (bug.vx < 0 ? -1 : 1) * step.drift;
        bug.y += bug.vy * dt;
        bug.x += bug.vx * dt;
        if (bug.x < 6) { bug.x = 6; bug.vx = Math.abs(bug.vx); }
        if (bug.x > maxX) { bug.x = maxX; bug.vx = -Math.abs(bug.vx); }
        bug.el.style.top = bug.y + "px";
        bug.el.style.left = bug.x + "px";
        if (overlaps(bug.el, 0.2)) {
          sting(bug);
          stung = true;
          return;
        }
        if (bug.y >= floor) {
          bug.el.remove();
          bug.el = null;
        }
      });
      balls.forEach(function (ball) {
        if (!ball.el || ball.popping) return;
        ball.vy = step.bubbleVy;
        ball.y += ball.vy * dt;
        ball.el.style.top = ball.y + "px";
        if (!stung && overlaps(ball.el, 0.06)) {
          pop(ball);
          return;
        }
        if (ball.y >= floor) {
          ball.el.remove();
          ball.el = null;
        }
      });
      balls = balls.filter(function (ball) { return ball.el; });
      bugs = bugs.filter(function (bug) { return bug.el; });
      if (running && !over && !loader.hidden) window.requestAnimationFrame(frame);
    }

    if (running) window.requestAnimationFrame(frame);
  }

  buildDoors();
  paint();
  syncWaiting(getNow());
  paintLoader(getNow());
  paintHighscores();

  var gameBooted = false;
  function beginShared() {
    paintHighscores();
    refreshRates();
    if (gameBooted) return;
    gameBooted = true;
    if (player && !loaderGone) startCatch(player);
  }
  bootBoard().then(beginShared, beginShared);
  window.setTimeout(beginShared, 4000);
  window.setInterval(pullBoard, 12000);

  window.setInterval(function () {
    var now = getNow();
    paint();
    syncWaiting(now);
    paintLoader(now);
  }, 1000);
})();
