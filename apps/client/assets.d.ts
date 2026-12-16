declare module "*.ttf" {
  const source: number;
  export default source;
}

declare module "sql.js/dist/*.wasm" {
  const url: string;
  export default url;
}
