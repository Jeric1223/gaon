declare module "*.css";

interface GaonBridge {
  pickFolder(): Promise<string | null>;
}

interface Window {
  gaon?: GaonBridge;
}
