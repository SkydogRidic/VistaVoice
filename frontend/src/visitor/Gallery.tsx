import { Link } from 'react-router-dom';
import type { Attraction } from '../api/types';
import { Icon } from '../components/Art';

const ling = '灵山大照壁 五明桥 佛足坛 五智门 菩提大道 九龙灌浴 降魔浮雕 阿育王柱 百子戏弥勒 祥符禅寺 灵山大佛 佛教文化博览馆 灵山梵宫 五印坛城 曼飞龙塔 无尽意斋'.split(' ');
const bay = '拈花广场 梵天花海 香月花街 拈花堂 五灯湖 鹿鸣谷'.split(' ');
const highlights = ['灵山大佛', '灵山梵宫', '九龙灌浴', '五印坛城', '香月花街', '梵天花海', '五灯湖', '鹿鸣谷'];

export function Illustration({ name }: { name: string }) {
  const town = bay.includes(name);
  const i = (town ? bay : ling).indexOf(name);
  const columns = town ? 3 : 4;
  const rows = town ? 2 : 4;
  return <div className="illustration" role="img" aria-label={name + ' · 景点示意图'}>
    {i >= 0 && <div style={{
      marginTop: name === "灵山大佛" || name === "九龙灌浴" || name === "阿育王柱" ? "16%" : "0",
      backgroundImage: town ? 'url(/art/bay.webp)' : 'url(/art/album.webp)',
      backgroundSize: columns * 100 + '% ' + rows * 100 + '%',
      backgroundPosition: (i % columns) * 100 / (columns - 1) + '% ' + Math.floor(i / columns) * 100 / (rows - 1) + '%',
    }}/>}
  </div>;
}

export function Gallery({ items, featured = false }: { items: Attraction[]; featured?: boolean }) {
  const selected = featured ? [...items.filter(a => highlights.includes(a.name)), ...items.filter(a => !highlights.includes(a.name))].slice(0, 4) : items;
  if (!items.length) return null;
  return <section className="gallery">
    <header>
      <h2>{featured ? '精选景点' : '景点图鉴'}</h2>
      {featured ? <Link to="/visitor/locate">全部景点 <Icon name="arrow" size={16}/></Link> : <small>共 {items.length} 处 · 插画仅供示意</small>}
    </header>
    <div className="gallery-list">
      {selected.map(item => <Link key={item.id} to={'/visitor/poi/' + encodeURIComponent(item.id)}>
        <Illustration name={item.name}/>
        <strong>{item.name}<Icon name="go" size={18}/></strong>
      </Link>)}
    </div>
  </section>;
}
