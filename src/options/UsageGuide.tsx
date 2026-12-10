import React, { useEffect, useRef, useState } from 'react';
import { Archive, ArrowRight, Check, ChevronRight, Circle, FileText, Folder, MousePointer2, Pause, Play, Plus, RotateCcw, Search, X } from 'lucide-react';
import { GUIDE_CATEGORIES, type GuideTopic } from './guideContent';
import './usageGuide.css';

const STAGES = ['操作前', '点哪里', '做完后'];

function AnimatedExample({ topic }: { topic: GuideTopic }) {
  const [stage, setStage] = useState(0);
  const [reducedMotion, setReducedMotion] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const [playing, setPlaying] = useState(() => !window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const [onScreen, setOnScreen] = useState(false);
  const [pageVisible, setPageVisible] = useState(!document.hidden);
  const example = useRef<HTMLElement>(null);

  useEffect(() => {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    const change = () => {
      setReducedMotion(media.matches);
      if (media.matches) setPlaying(false);
    };
    const visibility = () => setPageVisible(!document.hidden);
    const observer = new IntersectionObserver(([entry]) => setOnScreen(entry.isIntersecting));
    if (example.current) observer.observe(example.current);
    media.addEventListener('change', change);
    document.addEventListener('visibilitychange', visibility);
    return () => {
      observer.disconnect();
      media.removeEventListener('change', change);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, []);

  useEffect(() => {
    if (!playing || !onScreen || !pageVisible) return;
    const timer = window.setTimeout(() => {
      if (stage === 2) setPlaying(false);
      else setStage(stage + 1);
    }, stage === 1 ? 2800 : 2200);
    return () => window.clearTimeout(timer);
  }, [stage, playing, onScreen, pageVisible]);

  const { demo } = topic;
  const after = stage === 2;
  const rows = [...new Map([...demo.before, ...demo.after].map(row => [row.id, row])).values()];
  const shownRows = after ? demo.after : demo.before;

  return (
    <figure className="guide-example" ref={example} aria-label={`${topic.title}：分步动效示意`}>
      <figcaption className="guide-example-caption">
        <span>动效示意 <span className="guide-example-disclaimer">· 示例数据</span></span>
        <div className="guide-playback">
          <button type="button" onClick={() => {
            if (playing) setPlaying(false);
            else { if (stage === 2) setStage(0); setPlaying(true); }
          }} aria-label={playing ? '暂停演示' : '播放演示'}>
            {playing ? <Pause size={13} /> : <Play size={13} />}{playing ? '暂停' : '播放'}
          </button>
          <button type="button" onClick={() => { setStage(0); setPlaying(!reducedMotion); }} aria-label="重播演示">
            <RotateCcw size={13} />重播
          </button>
        </div>
      </figcaption>
      <div className={`guide-screen ${stage === 1 ? 'is-acting' : ''} ${after ? 'is-complete' : ''}`} aria-hidden="true">
        <div className="guide-screen-toolbar">
          <span className="guide-screen-brand"><Folder size={14} />TabSpace</span>
          <span className="guide-screen-tools"><Search size={14} /><Plus size={14} /><Archive size={14} /></span>
        </div>
        {demo.kind === 'search' && <div className="guide-demo-search"><Search size={13} />{stage === 0 ? '搜索网页…' : '设计'}</div>}
        <div className="guide-screen-title"><ChevronRight size={13} />{after ? demo.afterTitle ?? demo.title : demo.title}</div>
        <div className="guide-screen-rows">
          {rows.map(row => {
            const index = shownRows.findIndex(item => item.id === row.id);
            const value = shownRows[index] ?? row;
            return <div className={`guide-demo-row ${value.done ? 'is-done' : ''}`}
              key={row.id} style={{ opacity: index < 0 ? 0 : 1, transform: `translate(${(value.depth ?? 0) * 14}px, ${Math.max(index, 0) * 38}px)` }}>
              {demo.kind === 'todo' ? (value.done ? <Check size={14} /> : <Circle size={14} />) : <FileText size={14} />}
              <span className="guide-demo-row-label">{value.label}</span>
              {value.tag && <span className="guide-demo-tag">{value.tag}</span>}
            </div>;
          })}
        </div>
        <div className="guide-demo-action"><MousePointer2 size={20} /><span>{demo.action}</span></div>
        <div className="guide-demo-done"><Check size={14} />{after ? '完成，看看发生了什么变化' : '这里的演示不会操作你的网页'}</div>
      </div>
      <div className="guide-stage-buttons" role="group" aria-label="演示步骤">
        {STAGES.map((label, index) => <button type="button" key={label} aria-current={stage === index ? 'step' : undefined}
          onClick={() => { setStage(index); setPlaying(false); }}>
          <span>{index < stage ? <Check size={11} /> : index + 1}</span>{label}
        </button>)}
      </div>
      <p className="guide-stage-description" aria-live={playing ? 'off' : 'polite'}>
        {stage === 0 ? '先看看整理前的样子。' : stage === 1 ? demo.action : topic.result}
      </p>
    </figure>
  );
}

export function UsageGuide() {
  const [categoryId, setCategoryId] = useState(GUIDE_CATEGORIES[0].id);
  const [topicId, setTopicId] = useState(GUIDE_CATEGORIES[0].topics[0].id);
  const [query, setQuery] = useState('');
  const detail = useRef<HTMLElement>(null);
  const category = GUIDE_CATEGORIES.find(item => item.id === categoryId)!;
  const term = query.trim().toLocaleLowerCase();
  const matches = term
    ? GUIDE_CATEGORIES.flatMap(group => group.topics.filter(topic =>
      `${group.title} ${topic.title} ${topic.need} ${topic.steps.join(' ')} ${topic.note ?? ''}`.toLocaleLowerCase().includes(term),
    ))
    : category.topics;
  const selected = matches.find(topic => topic.id === topicId) ?? matches[0];

  const focusDetail = () => requestAnimationFrame(() => {
    detail.current?.focus({ preventScroll: true });
    if (window.matchMedia('(max-width: 680px)').matches) detail.current?.scrollIntoView({ block: 'start' });
  });

  const choose = (id: string, moveFocus = false) => {
    const group = GUIDE_CATEGORIES.find(item => item.topics.some(topic => topic.id === id));
    if (!group) return;
    setQuery('');
    setCategoryId(group.id);
    setTopicId(id);
    if (moveFocus) focusDetail();
  };

  return <div className="usage-guide">
    <section className="guide-intro" aria-labelledby="guide-intro-title">
      <h2 id="guide-intro-title">想做什么？选一个，看着学。</h2>
      <p>先看用途，再看演示。每次只学一个，照着 3 步就能用。</p>
      <ol className="guide-quickstart" aria-label="第一次用，从这里开始">
        {[
          { id: 'workspace', label: '建一个工作区', hint: '给正在做的事起个名' },
          { id: 'tree', label: '把相关网页放一起', hint: '拖一拖，关系就清楚了' },
          { id: 'search', label: '随时找到它们', hint: '记不住位置，就搜名字' },
        ].map((item, index) => <li key={item.id}><button type="button" onClick={() => choose(item.id, true)}>
          <span className="guide-start-number">{index + 1}</span><span><strong>{item.label}</strong><small>{item.hint}</small></span><ArrowRight size={14} />
        </button></li>)}
      </ol>
    </section>

    <div className="guide-browse-head">
      <h3>按你遇到的问题找</h3>
      <label className="guide-search"><Search size={15} aria-hidden="true" />
        <input aria-label="搜索使用指南" placeholder="搜索功能，比如：找回、标签" value={query} onChange={event => setQuery(event.target.value)} />
        {query && <button type="button" aria-label="清空指南搜索" onClick={() => setQuery('')}><X size={14} /></button>}
      </label>
    </div>
    <nav className="guide-categories" aria-label="功能分类">
      {GUIDE_CATEGORIES.map(group => <button type="button" key={group.id}
        aria-pressed={!term && categoryId === group.id} onClick={() => { setQuery(''); setCategoryId(group.id); setTopicId(group.topics[0].id); }}>
        {group.title}
      </button>)}
    </nav>
    <p className="guide-category-description" role="status">{term ? `找到 ${matches.length} 项相关功能` : category.description}</p>

    {selected ? <div className="guide-layout">
      <nav className="guide-topics" aria-label="选择要了解的功能">
        {matches.map(topic => <button type="button" key={topic.id} aria-pressed={selected.id === topic.id}
          onClick={() => { setTopicId(topic.id); focusDetail(); }}>
          <span>{topic.title}</span><ChevronRight size={14} />
        </button>)}
      </nav>
      <article className="guide-detail" ref={detail} tabIndex={-1} aria-labelledby="guide-topic-title">
        <header><h3 id="guide-topic-title">{selected.title}</h3><p>{selected.need}</p></header>
        <AnimatedExample topic={selected} key={selected.id} />
        <div className="guide-instructions">
          <h4>照着做</h4>
          <ol>{selected.steps.map(step => <li key={step}>{step}</li>)}</ol>
          <p className="guide-result"><Check size={16} aria-hidden="true" /><span>{selected.result}</span></p>
          {selected.note && <details className="guide-note"><summary>再了解一点</summary><p>{selected.note}</p></details>}
          {selected.settingsTarget && <a className="guide-settings-link" href={`#${selected.settingsTarget}`}>前往相关设置<ArrowRight size={14} /></a>}
        </div>
      </article>
    </div> : <div className="guide-empty"><Search size={24} aria-hidden="true" /><h3>没有找到相关功能</h3><p>换一个短词试试，比如「网页」「提醒」或「恢复」。</p><button type="button" className="btn-secondary" onClick={() => setQuery('')}>清空搜索，查看全部分类</button></div>}
  </div>;
}
