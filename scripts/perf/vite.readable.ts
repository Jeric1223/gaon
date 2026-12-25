// 프로파일용: 배포용 빌드 그대로 두고 함수 이름을 읽을 수 있게 최소화만 끈다.
import { defineConfig, mergeConfig } from "vite";
import base from "../../vite.config";

export default mergeConfig(base, defineConfig({ build: { minify: false } }));
