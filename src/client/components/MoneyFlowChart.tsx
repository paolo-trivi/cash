import {
  Layer,
  Rectangle,
  ResponsiveContainer,
  Sankey,
  Text,
  Tooltip,
  type SankeyLinkProps,
  type SankeyNodeProps,
} from 'recharts';
import { Amount, useAmountsHidden, useEuroText } from '@/components/Amount';
import { SideScroll } from '@/components/SideScroll';
import type { expenseFlow } from '@domain/summary';

type Flow = ReturnType<typeof expenseFlow>;

/** Oltre, un nome arriverebbe sopra quello della colonna prima. */
const MAX_NAME = 34;
const shorten = (name: string) =>
  name.length > MAX_NAME ? `${name.slice(0, MAX_NAME - 1).trimEnd()}…` : name;

function FlowNode({
  x,
  y,
  width,
  height,
  payload,
  euro,
}: SankeyNodeProps & { euro: (cents: number) => string }) {
  const last = !payload.targetNodes.length;
  const { amount } = payload as unknown as { amount: number };
  return (
    <Layer>
      <Rectangle
        x={x}
        y={y}
        width={width}
        height={Math.max(1, height)}
        fill="var(--expense)"
      />
      <Text
        x={last ? x - 8 : x + width + 8}
        y={y + height / 2}
        textAnchor={last ? 'end' : 'start'}
        verticalAnchor="middle"
        fill="var(--foreground)"
        fontSize={12}
      >
        {`${shorten(payload.name)} · ${euro(amount)}`}
      </Text>
    </Layer>
  );
}

/** Un nastro pieno: la curva predefinita si allarga nei tratti ripidi. */
function FlowLink(link: SankeyLinkProps) {
  const { sourceX, targetX, sourceY, targetY } = link;
  const { sourceControlX, targetControlX } = link;
  const half = Math.max(1, link.linkWidth) / 2;
  return (
    <path
      d={`M${sourceX},${sourceY - half}C${sourceControlX},${sourceY - half} ${targetControlX},${targetY - half} ${targetX},${targetY - half}L${targetX},${targetY + half}C${targetControlX},${targetY + half} ${sourceControlX},${sourceY + half} ${sourceX},${sourceY + half}Z`}
      fill="var(--expense)"
      fillOpacity={0.15}
    />
  );
}

/** Dal totale alle categorie alle sottocategorie, con spessori proporzionali. */
export function MoneyFlowChart({ flow, label }: { flow: Flow; label: string }) {
  const euro = useEuroText();
  const hidden = useAmountsHidden();
  // I nodi collegati al totale sono le categorie, dalla più alta.
  const top = flow.links
    .filter((link) => link.source === 0)
    .slice(0, 3)
    .map((link) => flow.nodes[link.target]!);
  const words = hidden
    ? 'Gli importi sono nascosti.'
    : `In tutto ${euro(flow.nodes[0]!.amount)}. Le voci più alte: ${top
        .map((node) => `${node.name} ${euro(node.amount)}`)
        .join(', ')}.`;
  const leaves = flow.nodes.filter(
    (_, index) => !flow.links.some((link) => link.source === index),
  ).length;
  return (
    <>
      <SideScroll label="Dove vanno i soldi, scorre di lato">
        <div
          role="img"
          aria-label={`${label}. ${words}`}
          style={{ height: Math.max(280, leaves * 34), minWidth: 860 }}
        >
          <ResponsiveContainer initialDimension={{ width: 860, height: 280 }}>
            <Sankey
              accessibilityLayer={false}
              data={flow}
              // Recharts chiama questa funzione da sé: un hook qui dentro non
              // funzionerebbe, quindi il testo dell'importo arriva da fuori.
              node={(props: SankeyNodeProps) => (
                <FlowNode {...props} euro={euro} />
              )}
              link={FlowLink}
              nodeWidth={10}
              nodePadding={18}
              sort={false}
              align="left"
              margin={{ top: 12, bottom: 12, left: 4, right: 4 }}
            >
              <Tooltip
                isAnimationActive={false}
                content={({ active, payload }) =>
                  active && payload[0] ? (
                    <div className="rounded-lg border bg-popover px-3 py-2 text-xs text-popover-foreground shadow-md">
                      <p>{String(payload[0].name).replace(' - ', ' › ')}</p>
                      <p className="font-semibold">
                        {euro(Number(payload[0].value))}
                      </p>
                    </div>
                  ) : null
                }
              />
            </Sankey>
          </ResponsiveContainer>
        </div>
      </SideScroll>
      {flow.below.length ? (
        <p className="mt-2 text-xs text-muted-foreground">
          Rimborsi più alti delle spese, già tolti dal totale:{' '}
          {flow.below.map((item, index) => (
            <span key={item.name}>
              {index ? ', ' : ''}
              {item.name} <Amount cents={item.amount} />
            </span>
          ))}
          .
        </p>
      ) : null}
    </>
  );
}
