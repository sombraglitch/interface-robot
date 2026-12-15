// answer-card template script — editable slot code. It runs against the
// overlay DOM with (root, api) in scope, exactly like freeform JS.
// A quoted field hole is replaced whole by the field's JSON
// value (a string stays a string, a list becomes an array), so this
// file reads like ordinary code before and after filling.
// The listen button needs no wiring here: the app wires [data-say].
const tplTitle = "{{title}}";
const tplLines = "{{lines}}";
const tplAccent = "{{accent}}";

const tplCard = root.querySelector(".tpl-answer-card");
const tplEmoji = root.querySelector(".tpl-answer-emoji");
if (tplCard) {
  tplCard.setAttribute("aria-label", tplTitle + ". " + tplLines.join(" "));
  tplCard.style.setProperty("--tpl-accent", tplAccent);
}
if (tplEmoji) {
  // A tap on the lead emoji replays a little pop — the card's one
  // playful beat, sized to the piece.
  tplEmoji.addEventListener("click", () => {
    tplEmoji.classList.remove("ov-pop");
    void tplEmoji.offsetWidth;
    tplEmoji.classList.add("ov-pop");
  });
}
