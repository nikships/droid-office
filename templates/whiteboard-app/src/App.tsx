import { action, useCard, useCardState } from './whiteboard';

export function App() {
  const card = useCard();
  const [count, setCount] = useCardState<number>('count');
  const clicks = count ?? 0;

  return (
    <main className="app">
      <header className="app-head">
        <span className="wb-eyebrow">App card</span>
        <h1 data-wb-id="title">{card?.title || document.title}</h1>
      </header>
      <section className="wb-panel" data-wb-id="counter">
        <p>
          Saved on the card: <strong>{clicks}</strong> {clicks === 1 ? 'click' : 'clicks'}
        </p>
        <div className="app-row">
          <button type="button" className="wb-btn" onClick={() => setCount(clicks + 1)}>
            Count
          </button>
          <button type="button" className="wb-btn primary" onClick={() => action('looks-good', { clicks })}>
            Looks good
          </button>
        </div>
      </section>
    </main>
  );
}
