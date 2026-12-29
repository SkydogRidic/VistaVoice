import { Illustration } from './Gallery';
import { Icon } from '../components/Art';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useApi } from '../lib/hooks';
import { publicApi } from '../api/endpoints';
import { Loading, ErrorState, EmptyState } from '../components/States';
import { useVisitor } from './VisitorContext';
import { DEFAULT_AVATAR_PRESET } from '../avatar/presets';

// Normal pace in backend/app/services/routing.py. The detail endpoint omits stay_min.
const minutes: Record<string, number> = {
  灵山大佛: 60, 灵山梵宫: 50, 五印坛城: 40, 佛教文化博览馆: 40, 香月花街: 40,
  九龙灌浴: 30, 祥符禅寺: 30, 五灯湖: 30, 梵天花海: 30, 拈花堂: 30, 鹿鸣谷: 30,
  无尽意斋: 25, 灵山大照壁: 15, 五明桥: 10, 佛足坛: 15, 五智门: 15, 菩提大道: 15,
  降魔浮雕: 15, 阿育王柱: 15, 百子戏弥勒: 10, 曼飞龙塔: 15,
};

export function Attraction() {
  const { attractionId = '' } = useParams();
  const navigate = useNavigate();
  const { scene } = useVisitor();
  const { data, loading, error, reload } = useApi(() => publicApi.attraction(attractionId), [attractionId]);

  if (loading) return <Loading label="正在翻阅解说点…" />;
  if (error) return <ErrorState message={`解说点加载失败：${error}`} onRetry={reload} />;
  if (!data) return <EmptyState title="没有找到这个解说点" hint="可能已下线，换一条路线逛逛吧。" />;

  const ask = () => {
    const question = `请给我讲讲「${data.name}」的故事。`;
    navigate(`/visitor/chat?q=${encodeURIComponent(question)}`);
  };

  const sections: { title: string; value?: string }[] = [
    { title: '位置', value: data.location },
    { title: '景点简介', value: data.params },
    { title: '核心功能', value: data.core_function },
    { title: '文化解读', value: data.culture },
    { title: '亮点', value: data.highlights },
    { title: '演出信息', value: data.performance_info },
    { title: '游览提示', value: data.remark },
  ];

  return (
    <div>
      <div className="page-head">
        <div>
          <p style={{ marginBottom: 4 }}>
            <Link to="/visitor/locate" className="link">
              ← 返回景点
            </Link>
            {scene ? <span style={{ marginLeft: 10 }}>{scene.name}</span> : null}
          </p>
          <h1>{data.name}</h1>
          <p>建议停留约 {minutes[data.name] ?? 20} 分钟</p>
        </div>
        <button type="button" className="btn btn-primary" onClick={ask}>
          <Icon name="sound"/>听{scene?.avatar?.name?.trim() || DEFAULT_AVATAR_PRESET.defaultName}讲解
        </button>
      </div>

      <div className="poi-layout">
        <aside className="card">
          <Illustration name={data.name}/>
          <small>景点插画 · 仅供示意</small>
          <Link to="/visitor/route" className="btn btn-ghost"><Icon name="clock"/>规划游览时长</Link>
        </aside>
        <div className="attraction-detail">
        {sections
          .filter((item) => item.value)
          .map((item) => (
            <section className="card" key={item.title}>
              <h3>{item.title}</h3>
              <p>{item.value}</p>
            </section>
          ))}
        {!sections.some((item) => item.value) && <EmptyState title="暂无详细资料" hint="可以直接向讲解员提问。" />}
        </div>
      </div>
    </div>
  );
}
