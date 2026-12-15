// Template code is imported as TEXT (Bun's text loader): a template is
// real editable files under client/src/templates/ — manifest.json plus
// one folder per template (template.html / template.css / template.js
// with {{field}} holes) — and the server bundles their exact bytes so
// the foundation can validate a fill and inject it deterministically.
// These declarations tell TypeScript those imports are strings.
declare module "*.html" {
  const content: string;
  export default content;
}
declare module "*.css" {
  const content: string;
  export default content;
}
declare module "*.json" {
  const content: string;
  export default content;
}
declare module "*template.js" {
  const content: string;
  export default content;
}
