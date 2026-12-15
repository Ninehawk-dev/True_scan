import { Chip, PageHead } from '../../components/ui';
import { API_BASE } from '../../lib/api';

const TOOLS = [
  { title: 'Generator', path: '/#/generate', about: 'Create single labels for any brand, with Product Details and the brand picker.' },
  { title: 'Lab scanner', path: '/lab', about: 'Capture test scans and mark each as genuine or counterfeit to measure accuracy.' },
  { title: 'Results & accuracy', path: '/#/results', about: 'Every verification with its four test scores, and accuracy from labelled scans.' },
];

export default function Tools() {
  const base = API_BASE || window.location.origin;
  return (
    <>
      <PageHead title="Admin tools" description="The engine's own screens. They open in a new tab and ask for your Godmode sign-in there." />
      <div className="grid cols-3">
        {TOOLS.map((tool) => (
          <div className="panel grid" style={{ gap: 8 }} key={tool.title}>
            <header style={{ margin: 0 }}>
              <h3>{tool.title}</h3>
              <Chip tone="ok">Godmode only</Chip>
            </header>
            <p className="small muted">{tool.about}</p>
            <a className="btn" href={`${base}${tool.path}`} target="_blank" rel="noopener noreferrer">
              Open {tool.title.toLowerCase()}
            </a>
          </div>
        ))}
      </div>
    </>
  );
}
