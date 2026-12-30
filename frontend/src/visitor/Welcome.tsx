import { Gallery } from './Gallery';
import { Icon } from '../components/Art';
import { useNavigate } from 'react-router-dom';
import { DigitalHumanStage } from '../avatar/DigitalHumanStage';
import { useApi } from '../lib/hooks';
import { publicApi } from '../api/endpoints';
import { useVisitor } from './VisitorContext';
import { DEFAULT_AVATAR_PRESET } from '../avatar/presets';

export function Welcome() {
  const { scene, guide } = useVisitor();
  const navigate = useNavigate();
  const { data: attractions } = useApi(() => (scene ? publicApi.attractions(scene.id) : Promise.resolve([])), [scene?.id]);

  if (!scene) return null;
  const guideName = guide?.avatar?.name?.trim() || scene.avatar?.name?.trim() || DEFAULT_AVATAR_PRESET.defaultName;
  const personaName = guide?.persona?.name;

  return (
    <div>
      <section className="welcome-hero">
        <div className="welcome-copy">
          <div className="eyebrow">无锡 · 太湖之滨</div>
          <h1>{scene.name}<span className="seal">智游</span></h1>
          <p>你好，我是你的专属讲解员{guideName}{personaName ? `，今天由「${personaName}」陪你聊` : ''}。<br/>
            {scene.id === 'nianhuawan' ? '一起逛花街、赏夜景，慢慢走进江南小镇。' : '从九龙灌浴到灵山大佛，沿途的故事讲给你听。'}
          </p>
          <div className="welcome-actions">
            <button className="btn btn-primary" onClick={() => navigate('/visitor/chat')}><Icon name="chat"/>开始对话</button>
            <button className="btn btn-ghost" onClick={() => navigate('/visitor/guide')}><Icon name="user"/>我的导游</button>
            <button className="btn btn-ghost" onClick={() => navigate('/visitor/route')}><Icon name="route"/>规划路线</button>
          </div>
        </div>
        <div className="home-stage">
          <DigitalHumanStage
            scene={{
              areaId: scene.id,
              areaName: scene.name,
              avatarName: guideName,
              welcomeText: scene.welcome_text,
              appearance: guide?.avatar?.id || scene.avatar?.appearance,
              outfit: scene.avatar?.outfit,
              modelUrl: guide?.avatar?.model_url,
              previewUrl: guide?.avatar?.preview_url,
              voice: guide?.voice ?? scene.avatar?.voice ?? null,
            }}
            state="idle"
            emotion="happy"
            speakRequest={null}
            showState={false}
            className="stage-frame"
          />
        </div>
      </section>

      <Gallery items={attractions ?? []} featured/>
    </div>
  );
}
