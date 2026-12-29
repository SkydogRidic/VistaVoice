import type { CapacitorConfig } from '@capacitor/cli';

/**
 * 游客端 Android 壳。APP 不内嵌 FastAPI/数据库，也不做本地 ASR/TTS/LLM；
 * 服务器地址由用户在 APP 内“服务器设置”中填写并持久化。
 * 第一阶段允许局域网 HTTP 调试，正式包切换 HTTPS（见 docs/phase1/app-shells.md）。
 */
const config: CapacitorConfig = {
  appId: 'com.vistavoice.guide',
  appName: 'VistaVoice',
  webDir: '../../frontend/dist',
  server: {
    androidScheme: 'http',
    cleartext: true,
  },
  android: {
    allowMixedContent: true,
    backgroundColor: '#f6f1e4',
  },
};

export default config;
