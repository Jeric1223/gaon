declare module "*.css";
declare module "*?raw" {
  const text: string;
  export default text;
}

interface GaonBridge {
  pickFolder(): Promise<string | null>;
}

interface Window {
  gaon?: GaonBridge;
}
