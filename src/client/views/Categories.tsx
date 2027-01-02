import { useState } from 'react';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import type { Category, CategoryInput, RuleInput } from '@domain/model';
import { categoryLabel, categoryTree } from '@domain/summary';
import {
  CategoryField,
  ChoiceField,
  ConfirmDialog,
  FormDialog,
  PageHeader,
  TextField,
} from '@/components/shared';
import { CheckField } from '@/components/TransactionDialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { toast } from '@/components/ui/toast';
import { api } from '@/lib/api';
import { movements } from '@/lib/format';
import { CATEGORY_ICONS, CategoryTile } from '@/lib/icons';
import { useStore } from '@/lib/store';

function CategoryDialog({
  category,
  parentId: initialParent = '',
  onClose,
}: {
  category?: Category;
  parentId?: string;
  onClose: () => void;
}) {
  const { act, categories, reload } = useStore();
  const [name, setName] = useState(category?.name ?? '');
  const [parentId, setParentId] = useState(category?.parentId ?? initialParent);
  const [icon, setIcon] = useState(category?.icon ?? '');
  const [excluded, setExcluded] = useState(category?.excluded ?? false);
  const [income, setIncome] = useState(category?.income ?? false);
  const [deleting, setDeleting] = useState(false);
  const hasChildren = categories.some((item) => item.parentId === category?.id);

  if (deleting && category)
    return (
      <ConfirmDialog
        title={`Eliminare ${category.name}?`}
        description="I movimenti restano, senza categoria. Si eliminano anche le sue regole e i suoi budget."
        confirmLabel="Elimina"
        onConfirm={() =>
          act(
            () => api('DELETE', `/categories/${category.id}`),
            'Categoria eliminata',
          )
        }
        onClose={onClose}
      />
    );
  return (
    <FormDialog
      title={category ? 'Modifica categoria' : 'Nuova categoria'}
      onSubmit={async () => {
        const input: CategoryInput = {
          name,
          parentId: parentId || null,
          icon: icon || null,
          excluded,
          // Una sottocategoria segue la sua categoria principale.
          income: !parentId && income,
        };
        if (category) await api('PUT', `/categories/${category.id}`, input);
        else await api('POST', '/categories', input);
        await reload();
      }}
      onClose={onClose}
      footer={
        category && !hasChildren ? (
          <Button
            type="button"
            variant="destructive"
            className="md:mr-auto"
            onClick={() => setDeleting(true)}
          >
            <Trash2 aria-hidden="true" />
            Elimina
          </Button>
        ) : null
      }
    >
      <TextField
        label="Nome"
        value={name}
        onChange={setName}
        maxLength={80}
        required
      />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {hasChildren ? null : (
          <ChoiceField
            label="Fa parte di"
            options={[
              { value: '', label: 'Nessuna, è principale' },
              ...categoryTree(categories)
                .filter((item) => item.id !== category?.id)
                .map((item) => ({ value: item.id, label: item.name })),
            ]}
            value={parentId}
            onChange={setParentId}
          />
        )}
        <ChoiceField
          label="Icona"
          options={[
            { value: '', label: 'Automatica' },
            ...Object.entries(CATEGORY_ICONS).map(([value, [, label]]) => ({
              value,
              label,
            })),
          ]}
          value={icon}
          onChange={setIcon}
        />
      </div>
      {parentId ? null : (
        <CheckField
          label="È una categoria di entrate"
          hint="Per esempio stipendio o affitti incassati."
          checked={income}
          onChange={setIncome}
        />
      )}
      <CheckField
        label="Non contare nei totali"
        hint="I movimenti di questa categoria restano nel saldo, ma non contano in nessun totale né nei budget."
        checked={excluded}
        onChange={setExcluded}
      />
    </FormDialog>
  );
}

function RuleDialog({ onClose }: { onClose: () => void }) {
  const { reload } = useStore();
  const [matchText, setMatchText] = useState('');
  const [categoryId, setCategoryId] = useState('');
  return (
    <FormDialog
      title="Nuova regola"
      description="Vale per i movimenti futuri, per quelli importati e per quelli ancora senza categoria. Maiuscole, spazi e punteggiatura non contano."
      disabled={!categoryId}
      onSubmit={async () => {
        const { applied } = await api<{ applied: number }>('POST', '/rules', {
          matchText,
          categoryId,
        } satisfies RuleInput);
        await reload();
        toast.add({
          type: 'success',
          title: 'Regola creata',
          description: `Categoria assegnata a ${movements(applied)}.`,
        });
      }}
      onClose={onClose}
    >
      <TextField
        label="La descrizione contiene"
        value={matchText}
        onChange={setMatchText}
        maxLength={200}
        required
      />
      <CategoryField
        value={categoryId}
        onChange={setCategoryId}
        none="Scegli la categoria…"
      />
    </FormDialog>
  );
}

type Dialog =
  | { kind: 'category'; category?: Category; parentId?: string }
  | { kind: 'rule' };

export function Categories() {
  const { act, categories, rules } = useStore();
  const [dialog, setDialog] = useState<Dialog>();
  return (
    <>
      <PageHeader
        title="Categorie"
        actions={[
          {
            label: 'Nuova categoria',
            icon: Plus,
            onClick: () => setDialog({ kind: 'category' }),
          },
        ]}
      />
      <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2 md:gap-5 lg:grid-cols-3">
        {categoryTree(categories).map((parent) => (
          <Card
            key={parent.id}
            size="sm"
            className="max-md:gap-1 max-md:py-1.5"
          >
            <CardHeader>
              <CardTitle className="@max-[14rem]/card-header:col-span-2 flex min-w-0 items-center gap-2 max-md:min-h-[2.75rem] max-md:text-base">
                <CategoryTile categories={categories} id={parent.id} />
                <span className="min-w-0 break-words">{parent.name}</span>
                {parent.income ? (
                  <Badge variant="secondary">Entrate</Badge>
                ) : null}
                {parent.excluded ? (
                  <Badge variant="secondary">Non conta</Badge>
                ) : null}
              </CardTitle>
              {/* Con il testo molto ingrandito i pulsanti scendono sotto al nome. */}
              <CardAction className="@max-[14rem]/card-header:col-start-1 @max-[14rem]/card-header:row-start-2 @max-[14rem]/card-header:justify-self-start">
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Aggiungi una sottocategoria a ${parent.name}`}
                  onClick={() =>
                    setDialog({ kind: 'category', parentId: parent.id })
                  }
                >
                  <Plus aria-hidden="true" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Modifica ${parent.name}`}
                  onClick={() =>
                    setDialog({ kind: 'category', category: parent })
                  }
                >
                  <Pencil aria-hidden="true" />
                </Button>
              </CardAction>
            </CardHeader>
            {parent.children.length ? (
              <CardContent className="flex flex-wrap gap-1.5 max-md:gap-2 max-md:pb-1.5">
                {parent.children.map((child) => (
                  <Button
                    key={child.id}
                    variant="secondary"
                    size="xs"
                    className="max-w-full max-md:h-[2.75rem]"
                    onClick={() =>
                      setDialog({ kind: 'category', category: child })
                    }
                  >
                    <span className="truncate">{child.name}</span>
                  </Button>
                ))}
              </CardContent>
            ) : null}
          </Card>
        ))}
      </div>
      <Card>
        <CardHeader>
          <CardTitle>Regole automatiche</CardTitle>
          <CardDescription>
            Scelgono da sole la categoria, in base alla descrizione. Se ne
            valgono più di una, vince quella con il testo più lungo.
          </CardDescription>
          <CardAction>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setDialog({ kind: 'rule' })}
            >
              <Plus aria-hidden="true" />
              Nuova regola
            </Button>
          </CardAction>
        </CardHeader>
        <CardContent>
          {rules.length ? (
            <ul className="divide-y">
              {rules.map((rule) => (
                <li key={rule.id} className="flex items-center gap-3 py-2">
                  <span className="flex min-w-0 flex-1 flex-col md:flex-row md:justify-between md:gap-3">
                    <span className="truncate">«{rule.matchText}»</span>
                    <span className="truncate text-muted-foreground max-md:text-xs">
                      {categoryLabel(categories, rule.categoryId)}
                    </span>
                  </span>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Elimina la regola ${rule.matchText}`}
                    onClick={() =>
                      void act(
                        () => api('DELETE', `/rules/${rule.id}`),
                        'Regola eliminata',
                      )
                    }
                  >
                    <Trash2 aria-hidden="true" />
                  </Button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-muted-foreground">Nessuna regola.</p>
          )}
        </CardContent>
      </Card>
      {dialog?.kind === 'category' ? (
        <CategoryDialog
          category={dialog.category}
          parentId={dialog.parentId}
          onClose={() => setDialog(undefined)}
        />
      ) : null}
      {dialog?.kind === 'rule' ? (
        <RuleDialog onClose={() => setDialog(undefined)} />
      ) : null}
    </>
  );
}
