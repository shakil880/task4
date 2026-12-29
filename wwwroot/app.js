const defaultMoves = ["Rock", "Paper", "Scissors"];
const moveImages = {
  rock: "/images/rock.svg",
  paper: "/images/paper.svg",
  scissors: "/images/scissors.svg"
};
const extraNames = ["Osiris", "Fire", "Borg", "Comet", "Moss", "Echo", "Viper", "Nova", "Frost", "Rune", "Cinder", "Orbit"];
let moves = [...defaultMoves];
let draft = [];
let roundId = null;
let expectedHash = null;
let busy = false;
let dragged = null;

const $ = selector => document.querySelector(selector);
const moveList = $("#moves");
const startButton = $("#start-round");
const statusText = $("#status");
const resultPanel = $("#result");
const settings = $("#settings");
const settingsMoves = $("#settings-moves");

function showMoves() {
  moveList.replaceChildren();
  moves.forEach(move => {
    const button = document.createElement("button");
    button.className = "move flex flex-col items-center justify-center gap-2 rounded border border-slate-600 bg-slate-700 p-4 text-lg font-semibold hover:border-lime-400 disabled:opacity-50";
    const imagePath = moveImages[move.toLowerCase()];
    if (imagePath) {
      const image = document.createElement("img");
      image.src = imagePath;
      image.alt = "";
      image.className = "h-16 w-16";
      button.append(image);
    } else {
      const icon = document.createElement("span");
      icon.textContent = "✦";
      icon.className = "text-3xl text-lime-300";
      button.append(icon);
    }
    const label = document.createElement("span");
    label.textContent = move;
    button.append(label);
    button.disabled = !roundId || busy;
    button.addEventListener("click", () => play(move));
    moveList.append(button);
  });
}

function newName() {
  const unused = extraNames.filter(name => !draft.some(move => move.toLowerCase() === name.toLowerCase()));
  if (unused.length) return unused[Math.floor(Math.random() * unused.length)];
  let number = 1;
  while (draft.some(move => move.toLowerCase() === `wild ${number}`)) number++;
  return `Wild ${number}`;
}

function showSettings() {
  settingsMoves.replaceChildren();
  draft.forEach((move, index) => {
    const row = document.createElement("div");
    row.className = "settings-row flex items-center gap-2 rounded border border-slate-600 p-2";
    row.draggable = true;

    const grip = document.createElement("span");
    grip.textContent = "↕";
    grip.className = "cursor-grab text-slate-400";

    const input = document.createElement("input");
    input.value = move;
    input.maxLength = 32;
    input.setAttribute("aria-label", `Move ${index + 1}`);
    input.className = "min-w-0 flex-1 rounded bg-slate-900 px-2 py-2";
    input.addEventListener("input", () => { draft[index] = input.value; });

    row.append(grip, input);
    row.addEventListener("dragstart", () => {
      dragged = index;
      row.classList.add("dragging");
    });
    row.addEventListener("dragend", () => {
      dragged = null;
      row.classList.remove("dragging");
    });
    row.addEventListener("dragover", event => event.preventDefault());
    row.addEventListener("drop", event => {
      event.preventDefault();
      if (dragged === null || dragged === index) return;
      const [item] = draft.splice(dragged, 1);
      draft.splice(index, 0, item);
      showSettings();
    });
    settingsMoves.append(row);
  });
  $("#remove-moves").disabled = draft.length <= 3;
}

async function postJson(url, body) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Request failed.");
  return data;
}

async function startRound() {
  startButton.disabled = true;
  try {
    const round = await postJson("/api/rounds", { moves });
    roundId = round.roundId;
    expectedHash = round.commitment;
    $("#commitment").textContent = `Computer's commitment: ${expectedHash}`;
    $("#commitment").hidden = false;
    resultPanel.hidden = true;
    statusText.textContent = "The computer has chosen. Pick a move.";
    startButton.hidden = true;
    showMoves();
  } catch (error) {
    statusText.textContent = error.message;
    startButton.disabled = false;
  }
}

async function play(move) {
  if (!roundId || busy) return;
  busy = true;
  showMoves();
  try {
    const game = await postJson(`/api/rounds/${roundId}/play`, { move });
    const verified = await verify(game);
    const result = { win: "You win!", lose: "You lose.", draw: "It's a draw." }[game.result];
    $("#result-title").textContent = result;
    $("#result-text").textContent = `You chose ${game.playerMove}; computer chose ${game.computerMove}.`;
    $("#proof-status").textContent = verified ? "Commitment verified." : "Commitment did not match.";
    $("#proof").replaceChildren();
    for (const [label, value] of Object.entries({
      Commitment: game.commitment,
      Key: game.key,
      Nonce: game.nonce
    })) {
      const line = document.createElement("div");
      const term = document.createElement("dt");
      const detail = document.createElement("dd");
      term.textContent = label;
      detail.textContent = value;
      line.append(term, detail);
      $("#proof").append(line);
    }
    resultPanel.hidden = false;
    $("#commitment").hidden = true;
    statusText.textContent = verified ? "Round complete." : "Could not verify the computer's move.";
    startButton.textContent = "Play again";
    startButton.hidden = false;
    roundId = null;
    expectedHash = null;
  } catch (error) {
    statusText.textContent = error.message;
    startButton.textContent = "Start a new round";
    startButton.hidden = false;
    roundId = null;
  } finally {
    busy = false;
    startButton.disabled = false;
    showMoves();
  }
}

async function verify(game) {
  const keyBytes = Uint8Array.from(atob(game.key), char => char.charCodeAt(0));
  const key = await crypto.subtle.importKey("raw", keyBytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const message = `${game.computerMove}\n${game.nonce}\n${game.moves.join("\n")}`;
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message));
  const hash = [...new Uint8Array(signature)].map(byte => byte.toString(16).padStart(2, "0")).join("");
  return hash === game.commitment && game.commitment === expectedHash;
}

$("#open-settings").addEventListener("click", () => {
  draft = [...moves];
  $("#settings-error").textContent = "";
  showSettings();
  settings.showModal();
});
$("#add-moves").addEventListener("click", () => {
  draft.push(newName());
  draft.push(newName());
  showSettings();
});
$("#remove-moves").addEventListener("click", () => {
  if (draft.length > 3) draft.splice(-2);
  showSettings();
});
$("#cancel-settings").addEventListener("click", () => settings.close());
$("#save-settings").addEventListener("click", () => {
  const names = draft.map(move => move.trim());
  const unique = new Set(names.map(move => move.toLowerCase()));
  const error = names.length < 3 || names.length % 2 === 0
    ? "Use an odd number of at least three moves."
    : names.some(move => !move || move.length > 32)
      ? "Move names must be between 1 and 32 characters."
      : unique.size !== names.length
        ? "Move names must be unique."
        : "";
  $("#settings-error").textContent = error;
  if (error) return;
  moves = names;
  roundId = null;
  expectedHash = null;
  resultPanel.hidden = true;
  startButton.textContent = "Start round";
  startButton.hidden = false;
  startButton.disabled = false;
  $("#commitment").hidden = true;
  statusText.textContent = "Settings saved.";
  showMoves();
  settings.close();
});
startButton.addEventListener("click", startRound);
showMoves();
