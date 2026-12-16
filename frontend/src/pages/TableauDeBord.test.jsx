import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '../components/Toast'
import TableauDeBord from './TableauDeBord'

// SCRUM-280 : tableau de bord (Prototype-tableau-de-bord) ; SCRUM-281 : taux de remplissage et de présence du serveur
// Serveur simulé : GET /auth/moi (compte connecté ou 401) ; GET /tableau-de-bord/indicateurs?periode=… (taux de la
// période, ou erreur, ou réponse qui n'arrive pas)
const taux = (valeur, precedente, provisoire = true) => ({ valeur, precedente, provisoire, aucune_donnee: valeur === null })
const INDICATEURS = {
  mois: { remplissage: taux(80, 72), presence: taux(88, 91) },
  dernier: { remplissage: taux(72, 68, false), presence: taux(91, 91, false) },
  trois: { remplissage: taux(75, null), presence: taux(null, null) },
  annee: { remplissage: taux(null, 70), presence: taux(90, null) },
}
// SCRUM-282 : actions à traiter du serveur (5 lignes, comme le prototype ; la 6e catégorie à 0 est masquée)
const element = (id) => ({ session: { id, intitule: `Session ${id}`, date_debut: '2026-12-07', date_fin: '2026-12-08' },
  nom: 'Convocation', detail: 'Envoi non parti', onglet: 'documents', lien: `/sessions/${id}` })
const categorie = (code, nombre) => ({ code, nombre, elements: Array.from({ length: nombre }, (_, i) => element(i + 1)) })
const ACTIONS_SERVEUR = { total: 9, categories: [categorie('envois-echec', 2), categorie('documents-manquants', 3),
  categorie('envoi-retard', 1), categorie('signatures-attente', 2), categorie('emargement-cloturer', 1), categorie('sessions-peu-remplies', 0)] }
// SCRUM-283 : conformité Qualiopi du serveur (comme le prototype : 75 %, 24 sur 32, 4 formations incomplètes)
const QUALIOPI_SERVEUR = { valides: 24, a_completer: 8, total: 32, taux: 75, etiquette: 'En bonne voie', formations_incompletes: 4, indicateurs: [] }
let compte = null
let serveur = 'ok'
beforeEach(() => {
  compte = { id: 1, email: 'nassiba@organisme.fr', prenom: 'nassiba', nom: 'Brahimi', organisme: { id: 1 } }
  serveur = 'ok'
  vi.stubGlobal('fetch', vi.fn(async (url) => {
    if (url.includes('/tableau-de-bord/actions')) return { ok: true, status: 200, json: async () => ACTIONS_SERVEUR }
    if (url.includes('/tableau-de-bord/qualiopi')) return { ok: true, status: 200, json: async () => QUALIOPI_SERVEUR }
    if (url.includes('/tableau-de-bord/indicateurs')) {
      if (serveur === 'attente') return new Promise(() => {})
      if (serveur === 'erreur') return { ok: false, status: 500, json: async () => ({}) }
      const periode = new URL(url, 'http://ecran.test').searchParams.get('periode')
      return { ok: true, status: 200, json: async () => ({ periode, ...INDICATEURS[periode] }) }
    }
    return compte
      ? { ok: true, status: 200, json: async () => compte }
      : { ok: false, status: 401, json: async () => ({ code: 'NON_CONNECTE' }) }
  }))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

// Page d'arrivée (SCRUM-280, corrections) : `etat` = state de la navigation (message d'arrivée)
const afficher = (etat) => render(
  <MemoryRouter initialEntries={[{ pathname: '/tableau-de-bord', state: etat }]}>
    <ToastProvider><TableauDeBord /></ToastProvider>
  </MemoryRouter>,
)
const cartes = () => within(screen.getByRole('region', { name: 'Chiffres clés' })).getAllByRole('article')
const texte = (e) => e.textContent.replace(/\s/g, ' ')
const textes = () => cartes().map(texte)
const appelsIndicateurs = () => fetch.mock.calls.map(([url]) => url).filter((url) => url.includes('/tableau-de-bord/indicateurs'))
const CSS = readFileSync(resolve(process.cwd(), 'src/tableauDeBord/tableauDeBord.css'), 'utf-8')
const regle = (selecteur) => {
  const debut = CSS.indexOf(`\n${selecteur}{`)
  return debut < 0 ? '' : CSS.slice(CSS.indexOf('{', debut) + 1, CSS.indexOf('}', debut))
}

describe('Page d’arrivée (SCRUM-280, corrections)', () => {
  it('le message d’arrivée (« Vous êtes connecté… ») s’affiche en bas de l’écran, sans décaler la page', async () => {
    afficher({ message: 'Vous êtes connecté. Bienvenue sur Quali-formation !' })
    const message = await screen.findByText('Vous êtes connecté. Bienvenue sur Quali-formation !')
    expect(message.closest('output.toast')).not.toBeNull()
    expect(message.closest('.tdb')).toBeNull()
  })

  it('sans message : rien en bas de l’écran', () => {
    const { container } = afficher()
    expect(container.querySelector('output.toast').hidden).toBe(true)
  })
})

describe('Sur un seul écran (SCRUM-280, corrections)', () => {
  it('au-dessus de 1180 px : la page prend la hauteur de la fenêtre, la grille le reste, seule la liste des actions défile', () => {
    const media = CSS.slice(CSS.indexOf('@media (min-width:1181px){'), CSS.indexOf('@media (max-width:1180px)'))
    for (const morceau of [
      '.contenu:has(> .tdb){display:flex;flex-direction:column;height:calc(100vh / var(--echelle));padding-bottom:16px}',
      '.tdb{flex:1;min-height:0;display:flex;flex-direction:column}',
      '.tdb-grille{flex:1;min-height:0;grid-template-rows:minmax(0,1fr)}',
      '.tdb-actions{flex:1;min-height:0;display:flex;flex-direction:column}',
      '.tdb-actions .tdb-liste{flex:1;min-height:0;overflow-y:auto}',
    ]) expect(media).toContain(morceau)
    expect(CSS).toContain('@media (max-width:1180px){.tdb-grille{grid-template-columns:minmax(0,1fr)}}') // une colonne : la page défile
  })

  it('cartes compactes, graphique sur la hauteur restante (200 px au moins), Qualiopi et actions resserrés', () => {
    expect(regle('.tdb-carte')).toContain('gap:6px;min-width:0;padding:12px 16px')
    expect(regle('.tdb-carte-ic')).toContain('width:38px;height:38px')
    expect(regle('.tdb-nombre')).toContain('font-size:calc(28 * var(--px-texte))')
    expect(regle('.tdb-graphique')).toContain('flex:1')
    expect(regle('.tdb-graphique-dessin')).toContain('flex:1;min-height:200px')
    expect(regle('.tdb-qualiopi')).toContain('padding:12px 14px')
    expect(regle('.tdb-qualiopi-milieu')).toContain('margin-top:10px')
    expect(regle('.tdb-anneau svg')).toBe('width:calc(80 * var(--px-texte));height:calc(80 * var(--px-texte))')
    expect(regle('.tdb-anneau-texte b')).toContain('font-size:calc(20 * var(--px-texte))')
    expect(regle('.tdb-liste')).toContain('gap:6px')
    expect(regle('.tdb-action')).toContain('padding:9px 12px')
    expect(regle('.tdb-action-ic')).toContain('width:30px;height:30px')
    expect(regle('.tdb-action-nb')).toContain('font-size:calc(18 * var(--px-texte))')
    expect(regle('.tdb-actions-tete')).toContain('padding:12px 18px')
    expect(regle('.tdb-total')).toContain('font-size:calc(24 * var(--px-texte))')
  })

  it('l’anneau Qualiopi fait 80 px ; la liste des actions est dans son propre bloc (en-tête à part)', async () => {
    afficher()
    await within(screen.getByRole('region', { name: 'Conformité Qualiopi' })).findByText('75 %')
    const anneau = document.querySelector('.tdb-anneau svg')
    expect([anneau.getAttribute('width'), anneau.getAttribute('height')]).toEqual(['80', '80'])
    const actions = screen.getByRole('region', { name: 'Actions à traiter' })
    expect(actions.classList.contains('tdb-actions')).toBe(true)
    await within(actions).findAllByRole('listitem')
    expect(actions.querySelector('.tdb-actions-tete + .tdb-liste')).not.toBeNull()
  })
})

describe('En-tête', () => {
  it('« Bonjour » suivi du prénom de l’utilisateur connecté, avec une majuscule', async () => {
    afficher()
    expect(await screen.findByRole('heading', { level: 1, name: 'Bonjour Nassiba' })).toBeTruthy()
  })

  it('sans prénom connu : « Bonjour » seul', async () => {
    compte = null
    afficher()
    await vi.waitFor(() => expect(fetch).toHaveBeenCalled())
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Bonjour')
  })
})

describe('Les 3 cartes et le sélecteur de période', () => {
  it('3 cartes : chiffre d’affaires (exemple) ; remplissage et présence du serveur, avec leur évolution en points (Ce mois-ci)', async () => {
    afficher()
    await vi.waitFor(() => expect(textes()[1]).toContain('80'))
    expect(textes()).toEqual([
      '+21 %18 450€Chiffre d’affaires estimé',
      '+8 pts80%Taux de remplissageprovisoire',
      '−3 pts88%Taux de présenceprovisoire',
    ])
    for (const carte of cartes()) {
      expect(carte.querySelector('.tdb-carte-ic svg')).not.toBeNull()
      expect(carte.querySelector('.tdb-evolution svg')).not.toBeNull()
      expect(carte.getAttribute('aria-busy')).toBe('false')
    }
    expect(appelsIndicateurs()).toEqual([expect.stringMatching(/\/tableau-de-bord\/indicateurs\?periode=mois$/)])
  })

  it('« Ce mois-ci » est choisi par défaut, parmi les 4 périodes', () => {
    afficher()
    const periodes = within(screen.getByRole('group', { name: 'Période' })).getAllByRole('button')
    expect(periodes.map((b) => b.textContent)).toEqual(['Ce mois-ci', 'Mois dernier', '3 derniers mois', 'Cette année'])
    expect(periodes.map((b) => b.getAttribute('aria-pressed'))).toEqual(['true', 'false', 'false', 'false'])
  })

  it('changer de période relit les taux sur le serveur et change les 3 cartes, et seulement elles', async () => {
    afficher()
    await vi.waitFor(() => expect(textes()[1]).toContain('80'))
    const graphiqueAvant = screen.getByRole('img', { name: 'Évolution du chiffre d’affaires estimé' }).textContent
    fireEvent.click(screen.getByRole('button', { name: 'Mois dernier' }))
    expect(screen.getByRole('button', { name: 'Mois dernier' }).getAttribute('aria-pressed')).toBe('true')
    await vi.waitFor(() => expect(textes()[1]).toContain('72'))
    // Mois dernier : terminé, donc pas « provisoire » (RG09) ; évolution nulle : « +0 pts »
    expect(textes()).toEqual(['−10 %15 200€Chiffre d’affaires estimé', '+4 pts72%Taux de remplissage', '+0 pts91%Taux de présence'])
    expect(screen.getByRole('img', { name: 'Évolution du chiffre d’affaires estimé' }).textContent).toBe(graphiqueAvant)
    expect(appelsIndicateurs().at(-1)).toMatch(/periode=dernier$/)
  })
})

describe('Cartes de taux : nouveaux états (SCRUM-281)', () => {
  it('RG08 : aucune donnée sur la période : « — » et « Aucune session sur la période », sans évolution ni « provisoire »', async () => {
    afficher()
    fireEvent.click(screen.getByRole('button', { name: '3 derniers mois' }))
    await vi.waitFor(() => expect(textes()[2]).toContain('—'))
    const presence = cartes()[2]
    expect(texte(presence)).toBe('—Taux de présenceAucune session sur la période')
    expect(presence.querySelector('.tdb-evolution')).toBeNull()
    expect(presence.querySelector('.tdb-provisoire')).toBeNull()
    expect(presence.getAttribute('aria-label')).toBe('Taux de présence : Aucune session sur la période')
  })

  it('RG07 : période précédente sans donnée : pastille « Nouveau » à la place de l’évolution', async () => {
    afficher()
    fireEvent.click(screen.getByRole('button', { name: '3 derniers mois' }))
    await vi.waitFor(() => expect(textes()[1]).toContain('75'))
    const remplissage = cartes()[1]
    expect(texte(remplissage)).toBe('Nouveau75%Taux de remplissageprovisoire')
    expect(remplissage.querySelector('.tdb-evolution.tdb-nouveau svg')).not.toBeNull()
    expect(remplissage.getAttribute('aria-label')).toBe('Taux de remplissage : 75 %, Nouveau, provisoire')
    // Cette année : remplissage sans donnée (l'an dernier avait 70 %), présence « Nouveau »
    fireEvent.click(screen.getByRole('button', { name: 'Cette année' }))
    await vi.waitFor(() => expect(textes()[2]).toContain('90'))
    expect(textes().slice(1)).toEqual(['—Taux de remplissageAucune session sur la période', 'Nouveau90%Taux de présenceprovisoire'])
  })

  it('RG09 : « provisoire » sous le taux tant que la période n’est pas terminée', async () => {
    afficher()
    await vi.waitFor(() => expect(textes()[1]).toContain('80'))
    expect(cartes()[1].querySelector('.tdb-provisoire').textContent).toBe('provisoire')
    expect(cartes()[0].querySelector('.tdb-provisoire')).toBeNull() // chiffre d'affaires d'exemple
    fireEvent.click(screen.getByRole('button', { name: 'Mois dernier' }))
    await vi.waitFor(() => expect(textes()[1]).toContain('72'))
    expect(document.querySelector('.tdb-provisoire')).toBeNull()
  })

  it('pendant le chargement : attente discrète dans les cartes de taux, le reste de la page s’affiche', () => {
    serveur = 'attente'
    afficher()
    const [ca, remplissage, presence] = cartes()
    for (const carte of [remplissage, presence]) {
      expect(carte.getAttribute('aria-busy')).toBe('true')
      expect(carte.querySelector('.tdb-attente')).not.toBeNull()
      expect(carte.classList.contains('en-attente')).toBe(true)
    }
    expect(remplissage.getAttribute('aria-label')).toBe('Taux de remplissage : chargement')
    expect(ca.getAttribute('aria-busy')).toBe('false')
    expect(texte(ca)).toBe('+21 %18 450€Chiffre d’affaires estimé')
    expect(screen.getByRole('region', { name: 'Actions à traiter' })).toBeTruthy()
  })

  it('changement de période : les taux précédents restent affichés, grisés, jusqu’à la réponse', async () => {
    afficher()
    await vi.waitFor(() => expect(textes()[1]).toContain('80'))
    serveur = 'attente'
    fireEvent.click(screen.getByRole('button', { name: 'Mois dernier' }))
    const remplissage = cartes()[1]
    expect(remplissage.classList.contains('en-attente')).toBe(true)
    expect(remplissage.getAttribute('aria-busy')).toBe('true')
    expect(texte(remplissage)).toContain('80')
    expect(regle('.tdb-carte.en-attente .tdb-nombre,.tdb-carte.en-attente .tdb-evolution')).toContain('opacity:.45')
  })

  it('en cas d’erreur : message simple dans les cartes de taux, sans casser le reste de la page', async () => {
    serveur = 'erreur'
    afficher()
    await vi.waitFor(() => expect(textes()[1]).toContain('—'))
    expect(textes().slice(1)).toEqual(['—Taux de remplissageTaux indisponible pour le moment', '—Taux de présenceTaux indisponible pour le moment'])
    expect(cartes()[1].querySelector('.tdb-note.erreur')).not.toBeNull()
    expect(texte(cartes()[0])).toBe('+21 %18 450€Chiffre d’affaires estimé')
    expect(screen.getByRole('region', { name: 'Conformité Qualiopi' })).toBeTruthy()
    // La période suivante est relue : de nouveau disponible
    serveur = 'ok'
    fireEvent.click(screen.getByRole('button', { name: 'Mois dernier' }))
    await vi.waitFor(() => expect(textes()[1]).toContain('72'))
  })

  it('les nouveaux textes restent dans la carte (retour à la ligne plutôt que débordement)', () => {
    expect(regle('.tdb-provisoire,.tdb-note')).toContain('min-width:0')
    expect(regle('.tdb-provisoire,.tdb-note')).toContain('overflow-wrap:anywhere')
    expect(regle('.tdb-provisoire,.tdb-note')).toContain('font-size:calc(12 * var(--px-texte))')
  })
})

describe('Graphique', () => {
  it('courbe du chiffre d’affaires des 6 derniers mois : valeurs, mois, montant prévu en pointillés', () => {
    afficher()
    expect(screen.getByRole('heading', { name: 'Évolution du chiffre d’affaires estimé' })).toBeTruthy()
    expect(screen.getByText('Montant estimé sur les 6 derniers mois · en pointillés : montant prévu')).toBeTruthy()
    const dessin = screen.getByRole('img', { name: 'Évolution du chiffre d’affaires estimé' })
    expect([...dessin.querySelectorAll('.tdb-valeur')].map((t) => t.textContent)).toEqual(['9,8 k€', '7,2 k€', '14,6 k€', '19,9 k€', '15,2 k€', '18,5 k€'])
    expect([...dessin.querySelectorAll('.tdb-mois')].map((t) => t.textContent)).toEqual(['Juil.', 'Août', 'Sept.', 'Oct.', 'Nov.', 'Déc.'])
    expect(dessin.querySelector('.tdb-mois.actuel').textContent).toBe('Déc.')
    expect(dessin.querySelector('.tdb-prevu text').textContent).toBe('prévu 31,1 k€')
    expect(dessin.querySelector('.tdb-prevu line').getAttribute('stroke-dasharray')).toBe('3 6')
    // Mois en cours : point plein (les autres sont vides)
    const points = [...dessin.querySelectorAll('g > circle')]
    expect(points.at(-1).getAttribute('fill')).toBe('#0E4A5C')
    expect(points[0].getAttribute('fill')).toBe('#fff')
  })

  it('« Nombre de sessions » change la courbe et le titre ; « Chiffre d’affaires » revient', () => {
    afficher()
    const bouton = screen.getByRole('button', { name: 'Nombre de sessions' })
    expect(bouton.getAttribute('aria-pressed')).toBe('false')
    fireEvent.click(bouton)
    expect(bouton.getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByRole('heading', { name: 'Évolution du nombre de sessions' })).toBeTruthy()
    expect(screen.getByText('Sessions réalisées sur les 6 derniers mois · en pointillés : sessions prévues')).toBeTruthy()
    const dessin = screen.getByRole('img', { name: 'Évolution du nombre de sessions' })
    expect([...dessin.querySelectorAll('.tdb-valeur')].map((t) => t.textContent)).toEqual(['3', '5', '6', '8', '7', '4'])
    expect(dessin.querySelector('.tdb-prevu text').textContent).toBe('prévu 9')
    fireEvent.click(screen.getByRole('button', { name: 'Chiffre d’affaires' }))
    expect(screen.getByRole('heading', { name: 'Évolution du chiffre d’affaires estimé' })).toBeTruthy()
  })
})

describe('Conformité Qualiopi (SCRUM-283 : calculée par le serveur, détail dans BlocQualiopi.test.jsx)', () => {
  it('icône, « Préparation à l’audit », « En bonne voie », 75 % conforme, indicateurs, formations incomplètes', async () => {
    afficher()
    const bloc = screen.getByRole('region', { name: 'Conformité Qualiopi' })
    await within(bloc).findByText('75 %')
    expect(bloc.querySelector('.tdb-qualiopi-ic svg')).not.toBeNull()
    expect(within(bloc).getByText('Préparation à l’audit')).toBeTruthy()
    expect(within(bloc).getByText('En bonne voie')).toBeTruthy()
    expect(texte(bloc.querySelector('.tdb-anneau-texte'))).toBe('75 %conforme')
    expect(within(bloc).getByText('indicateurs validés sur 32').previousSibling.textContent).toBe('24')
    expect(within(bloc).getByText('indicateurs à compléter').previousSibling.textContent).toBe('8')
    const incompletes = document.querySelector('.tdb-incompletes .tdb-action')
    expect(texte(incompletes)).toBe('4Formations incomplètesPreuves manquantesCompléter')
    expect(within(incompletes).getByRole('button', { name: 'Compléter : Formations incomplètes' })).toBeTruthy()
  })
})

describe('Actions à traiter (SCRUM-282 : calculées par le serveur, détail dans BlocActions.test.jsx)', () => {
  it('le bloc affiche les actions du serveur : total, une ligne par catégorie non vide, les envois en échec en premier et surlignés', async () => {
    afficher()
    const bloc = screen.getByRole('region', { name: 'Actions à traiter' })
    expect(within(bloc).getByText('Tâches qui demandent votre intervention')).toBeTruthy()
    const lignes = await within(bloc).findAllByRole('listitem')
    expect(bloc.querySelector('.tdb-total').textContent).toBe('9')
    expect(lignes.map(texte)).toEqual([
      '2Envois en échecAdresse e-mail à vérifierCorriger',
      '3Documents manquantsÀ joindre avant l’envoiAjouter',
      '1Envoi en retardDate conseillée dépasséeVoir',
      '2Signatures en attenteConventions non signéesRelancer',
      '1Émargement à clôturerSession terminée, à fermerClôturer',
    ])
    expect(lignes[0].classList.contains('urgent')).toBe(true)
    expect(lignes[0].style.getPropertyValue('--c')).toBe('#B42318')
    expect(lignes.slice(1).map((l) => l.style.getPropertyValue('--c'))).not.toContain('#B42318')
    expect(fetch.mock.calls.filter(([url]) => url.includes('/tableau-de-bord/actions'))).toHaveLength(1)
  })

  it('les actions ne dépendent pas de la période (RG37) : pas de nouvel appel en changeant de période', async () => {
    afficher()
    await within(screen.getByRole('region', { name: 'Actions à traiter' })).findAllByRole('listitem')
    fireEvent.click(screen.getByRole('button', { name: 'Cette année' }))
    await vi.waitFor(() => expect(fetch.mock.calls.some(([url]) => url.includes('periode=annee'))).toBe(true))
    expect(fetch.mock.calls.filter(([url]) => url.includes('/tableau-de-bord/actions'))).toHaveLength(1)
  })
})

describe('Clavier et débordement', () => {
  it('cartes atteignables au clavier (et boutons natifs), contour visible au focus', () => {
    afficher()
    for (const carte of cartes()) expect(carte.tabIndex).toBe(0)
    expect(cartes()[0].getAttribute('aria-label').replace(/\s/g, ' ')).toBe('Chiffre d’affaires estimé : 18 450 €, +21 %')
    for (const b of screen.getAllByRole('button')) expect(b.tagName).toBe('BUTTON')
    expect(regle('.tdb-carte:focus-visible,.tdb button:focus-visible')).toBe('outline:2px solid #0E4A5C;outline-offset:2px')
  })

  it('l’évolution reste dans la carte : elle passe à la ligne plutôt que de sortir, les colonnes peuvent rétrécir', () => {
    expect(regle('.tdb-carte-haut')).toContain('flex-wrap:wrap')
    expect(regle('.tdb-carte-haut')).toContain('min-width:0')
    expect(regle('.tdb-evolution')).toContain('max-width:100%')
    expect(regle('.tdb-cartes')).toContain('grid-template-columns:repeat(3,minmax(0,1fr))')
    expect(regle('.tdb-carte')).toContain('min-width:0')
    expect(regle('.tdb-grille')).toContain('grid-template-columns:minmax(0,1fr) calc(400 * var(--px-texte))')
    expect(CSS).toContain('@media (max-width:1180px){.tdb-grille{grid-template-columns:minmax(0,1fr)}}')
  })

  it('couleurs du prototype : bleu pétrole, ardoise, doré ; évolutions aux couleurs de l’Agent IA', () => {
    afficher()
    expect(cartes().map((c) => c.style.getPropertyValue('--k'))).toEqual(['#0E4A5C', '#475569', '#B7791F'])
    expect(regle('.tdb-evolution')).toContain('background:linear-gradient(135deg,#FDF2F8,#F3E8FF);color:#9333EA')
  })
})
