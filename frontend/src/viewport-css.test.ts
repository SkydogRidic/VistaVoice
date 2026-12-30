import { describe, expect, it } from 'vitest';
// @ts-expect-error frontend 的 tsconfig 没有引入 @types/node；测试在 Vitest Node 环境运行
import { readFileSync } from 'node:fs';

const visitorCss = readFileSync(new URL('./visitor.css', import.meta.url), 'utf8');
const adminCss = readFileSync(new URL('./styles.css', import.meta.url), 'utf8');

describe('Android WebView 99 视口兼容', () => {
  it('dvh 规则前提供 vh 回退（Chrome 99 不认识 dvh）', () => {
    expect(visitorCss).toMatch(/\[data-page="chat"\]\s*\{\s*height:\s*100vh;\s*height:\s*100dvh;/);
    expect(visitorCss).toMatch(/min-height:\s*100vh;\s*min-height:\s*100dvh;/);
    expect(visitorCss).toContain('grid-template-rows: min(29vh,320px) minmax(0,1fr);');
    expect(adminCss).toMatch(/\.admin-shell\s*\{\s*display:\s*flex;\s*min-height:\s*100vh;\s*min-height:\s*100dvh;/);
  });

  it('旧 WebView 的固定底栏按视觉视口定位并限制 100vw 宽度', () => {
    expect(visitorCss).toContain('@supports not (height: 100dvh)');
    expect(visitorCss).toContain('top: calc(100vh - var(--foot));');
    expect(visitorCss).toContain('width: 100vw; max-width: 100vw;');
  });

  it('弹窗遮罩跟随视觉视口宽度，避免右侧被裁切', () => {
    expect(adminCss).toMatch(/\.modal-backdrop\s*\{[\s\S]*?width:\s*100vw;[\s\S]*?max-width:\s*100vw;/);
  });

  it('访客端隐藏数字人悬浮标签，且不依赖旧 WebView 不支持的 :has()', () => {
    expect(visitorCss).toContain('.visitor-main .stage-card::after, .visitor-main .stage-badge, .visitor-main .dh-chip:not([data-tone="warn"]) { display: none; }');
    expect(visitorCss).not.toContain(':has(');
  });

  it('移动端隐藏访客页眉和 logo，但保留固定底部导航', () => {
    expect(visitorCss).toContain('.visitor-shell { --head: 0px; --edge: 4vw; --foot: calc(60px + env(safe-area-inset-bottom)); }');
    expect(visitorCss).toContain('.visitor-header .brand, .visitor-header .header-actions { display: none; }');
    expect(visitorCss).toContain('height: 0; min-height: 0; padding: 0; border: 0;');
    expect(visitorCss).toContain('.visitor-shell[data-native="true"] .visitor-header .brand,');
  });

  it('游客登录/注册弹窗的字段、提交与切换按钮分行排布', () => {
    expect(visitorCss).toContain('.visitor-auth-form { display: flex; flex-direction: column; gap: 14px; }');
    expect(visitorCss).toContain('.visitor-auth-form .auth-submit { width: 100%; min-height: 44px; font-size: 14px; }');
    expect(visitorCss).toContain('.visitor-auth-form .auth-switch { display: flex; justify-content: center; padding-top: 2px; }');
  });

  it('输入法弹出后的短高度竖屏仍保持单列聊天布局，并隐藏底部导航', () => {
    expect(visitorCss).toContain('@media (max-height: 510px) and (min-width: 761px) and (orientation: landscape)');
    expect(visitorCss).not.toContain('@media (max-height: 510px) {');
    expect(visitorCss).toContain('.visitor-shell[data-native="true"][data-keyboard-open="true"] { --foot: 0px; }');
    expect(visitorCss).toContain('.visitor-shell[data-native="true"][data-keyboard-open="true"] .visitor-nav { display: none; }');
    expect(visitorCss).toContain('.visitor-shell[data-native="true"][data-keyboard-open="true"] .portrait { display: none; }');
  });
});
