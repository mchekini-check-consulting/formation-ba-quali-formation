import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { routes } from '../App'
import { oublierIaActive } from '../parametres/useIaActive'
import * as service from './service'
import { elementsARelire, messageARelire, remplacerBloc } from './serviceIA'

// SCRUM-309 « Relire et valider les blocs proposés par l'IA » : « Valider ce bloc », « Modifié par vous », « Proposer une
// autre version », « Tout accepter », « Valider » refusé tant qu'il reste des éléments, « Formation créée ✓ » ;
// GET /organisme/parametres/ et POST /formations/ia/proposition/ simulés, formations en mode démo
const ok = (json, status = 200) => ({ ok: status < 400, status, json: async () => json })
const COMPTE = { id: 7, email: 'marie@centre.fr', prenom: 'Marie', nom: 'Arnaud', role: 'GESTIONNAIRE', organisme: { id: 3, raison_sociale: 'Centre' } }
const NEUF = ['public', 'objectifs', 'methodes', 'acces', 'handicap', 'positionnement', 'evaluation', 'suivi', 'satisfaction']
const PROPOSITION = {
  intitule: 'Excel – niveau intermédiaire', duree_heures: 14, modalite: null,
  objectifs: ['Utiliser les fonctions RECHERCHEX et SI', 'Créer un tableau croisé dynamique'],
  valeurs: { public: ['Salariés'], besoin: 'Gagner du temps', prerequis: 'Bases d’Excel', methodes: ['Exposés'], materiel: ['Salle équipée'],
    supports: ['Support de cours'], acces: ['Formulaire'], delai: '15 jours', lieu: 'Lyon', contact: 'Accueil', ref_handicap: 'Sophie Martin',
    amenagements: ['Rythme aménagé'], locaux: 'PMR', positionnement: ['Questionnaire de positionnement'], eval_pendant: ['Quiz'], evaluation: ['QCM'],
    criteres: '70 %', reconnaissance: 'ATTESTATION', nature_action: 'Action de formation', document: 'Attestation de réalisation',
    satisfaction: ['À chaud (fin de formation)'] },
  sources: { intitule: 'PDF', duree_heures: 'PDF', objectifs: 'IA', public: 'PDF', besoin: 'IA', methodes: 'PDF', ref_handicap: 'PARAMETRES' },
  blocs_proposes: NEUF, nom_source: 'programme-excel.pdf',
}
// Tout le reste déjà rempli (formateurs, tarif, programme relié aux objectifs, indicateurs) : seuls 2 blocs restent à relire
const SEQUENCE = { seq: 'Fonctions', duree: '14', modalite: 'Présentiel', contenu: 'SI', activites: 'Exercices',
  objectifs: ['Utiliser les fonctions RECHERCHEX et SI', 'Créer un tableau croisé dynamique'] }
const PRESQUE_TOUT = { ...PROPOSITION, blocs_proposes: ['public', 'methodes'],
  valeurs: { ...PROPOSITION.valeurs, formateurs: ['Nadia Haddad — formatrice bureautique'], tarif: '840', unite: 'Par apprenant', taxe: 'HT',
    financements: ['OPCO'], resultats_plan: 'Questionnaire à chaud', modules: [SEQUENCE] } }
const AUTRE = { intitule: null, duree_heures: null, modalite: null, objectifs: [], valeurs: { methodes: ['Ateliers', 'Études de cas'] },
  sources: { methodes: 'IA' }, blocs_proposes: ['methodes'], nom_source: 'programme-excel.pdf' }

function simuler(reponses = [PROPOSITION]) {
  const suite = [...reponses]
  const fetchMock = vi.fn(async (url) => {
    if (url.endsWith('/organisme/parametres/')) return ok({ identite: { ia_active: true } })
    if (url.includes('/formations/ia/proposition/')) return ok(suite.length > 1 ? suite.shift() : suite[0])
    return ok(COMPTE)
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}
const appelsIa = (fetchMock) => fetchMock.mock.calls.filter(([u]) => u.includes('/formations/ia/proposition/'))

async function ouvrir(adresse = '/formations/nouvelle') {
  const router = createMemoryRouter(routes, { initialEntries: [adresse] })
  render(<RouterProvider router={router} />)
  await screen.findByRole('heading', { name: 'Informations de base' })
  return router
}
async function importer() {
  fireEvent.click(await screen.findByRole('button', { name: '✨ Importer un document' }))
  fireEvent.change(screen.getByTestId('ia-fichier'), { target: { files: [new File(['%PDF'], 'programme-excel.pdf')] } })
  fireEvent.click(screen.getByRole('button', { name: '✨ Remplir les blocs' }))
  await screen.findByText(/L’IA a préparé/)
}
const tuile = (nom) => screen.getByRole('button', { name: new RegExp(`^${nom} :`) })
const compteur = () => document.querySelector('.prog-t').textContent
const bloc = () => screen.getByRole('dialog', { name: 'Informations de la formation' })

beforeEach(() => service.chargerExemples())
afterEach(() => { cleanup(); vi.unstubAllGlobals(); oublierIaActive() })

describe('relire un bloc proposé (SCRUM-309)', () => {
  it('critères 1 et 2 : Objectifs « Rédigé par l’IA », « Valider ce bloc » : « ✓ Validé » et compteurs +1', async () => {
    simuler()
    await ouvrir()
    await importer()
    expect(compteur()).toBe('0 / 13 blocs complétés')
    fireEvent.click(tuile('Objectifs'))
    expect(within(bloc()).getByText('✨ Rédigé par l’IA')).toBeTruthy()
    expect(within(bloc()).queryByRole('button', { name: 'Terminer' })).toBeNull()
    fireEvent.click(within(bloc()).getByRole('button', { name: 'Valider ce bloc' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(tuile('Objectifs').getAttribute('aria-label')).toBe('Objectifs : validé')
    expect(tuile('Objectifs').textContent).toBe('Objectifs✓ Validé')
    expect(tuile('Objectifs').className).toContain('ia-valide')
    expect(compteur()).toBe('1 / 13 blocs complétés')
    expect(document.querySelector('.tgroup.acc0 .tg-c').textContent).toBe('1 / 4')
    expect(screen.getByText(/8 blocs à relire \(marqués ✨\)/)).toBeTruthy()
  })

  it('RG5 : champ modifié puis validé : le texte modifié est gardé, source « Modifié par vous »', async () => {
    simuler()
    await ouvrir()
    await importer()
    fireEvent.click(tuile('Public et prérequis'))
    const besoin = within(bloc()).getByLabelText(/Quel besoin professionnel/)
    expect(within(bloc()).getAllByText('✨ Rédigé par l’IA')).toHaveLength(1)
    fireEvent.change(besoin, { target: { value: 'Mon besoin à moi' } })
    expect(within(bloc()).getByText('Modifié par vous')).toBeTruthy()
    fireEvent.click(within(bloc()).getByRole('button', { name: 'Valider ce bloc' }))
    fireEvent.click(tuile('Public et prérequis'))
    expect(within(bloc()).getByLabelText(/Quel besoin professionnel/).value).toBe('Mon besoin à moi')
    fireEvent.click(within(bloc()).getByRole('button', { name: 'Suivant →' }))
    // Intitulé modifié : « Modifié par vous » aussi
    fireEvent.keyDown(document, { key: 'Escape' })
    fireEvent.change(screen.getByLabelText('Intitulé de la formation', { exact: false }), { target: { value: 'Excel pour tous' } })
    expect(screen.getAllByText('Modifié par vous')).toHaveLength(1)
  })

  it('critère 5 : « Proposer une autre version » : seuls les champs du bloc changent, toujours « à relire »', async () => {
    const fetchMock = simuler([PROPOSITION, AUTRE])
    await ouvrir()
    await importer()
    fireEvent.click(tuile('Méthodes et moyens'))
    fireEvent.click(within(bloc()).getByRole('button', { name: '✨ Proposer une autre version' }))
    await waitFor(() => expect(appelsIa(fetchMock)).toHaveLength(2))
    const corps = appelsIa(fetchMock)[1][1].body
    expect([corps.get('bloc'), corps.get('fichier').name]).toEqual(['methodes', 'programme-excel.pdf'])
    await waitFor(() => expect(within(bloc()).getByText('2 choix sélectionnés')).toBeTruthy())
    expect(within(bloc()).getByText('Études de cas')).toBeTruthy()
    expect(within(bloc()).queryByText('Salle équipée')).toBeNull() // remplacé : l'autre version n'a pas de moyens techniques
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(tuile('Méthodes et moyens').textContent).toContain('✨ Proposé · à relire')
    fireEvent.click(tuile('Public et prérequis'))
    expect(within(bloc()).getByLabelText(/Quel besoin professionnel/).value).toBe('Gagner du temps')
  })

  it('autre version : rien de proposé ou IA indisponible : message, le bloc ne change pas', async () => {
    const vide = { ...AUTRE, valeurs: {}, sources: {}, blocs_proposes: [] }
    simuler([PROPOSITION, vide])
    await ouvrir()
    await importer()
    fireEvent.click(tuile('Méthodes et moyens'))
    fireEvent.click(within(bloc()).getByRole('button', { name: '✨ Proposer une autre version' }))
    expect(await screen.findByText('L’IA n’a pas proposé d’autre version pour ce bloc.')).toBeTruthy()
    expect(within(bloc()).getAllByText('1 choix sélectionné')).toHaveLength(3)
    vi.stubGlobal('fetch', vi.fn(async () => ok({ code: 'IA_INDISPONIBLE' }, 503)))
    fireEvent.click(within(bloc()).getByRole('button', { name: '✨ Proposer une autre version' }))
    expect(await screen.findByText('L’IA n’est pas disponible pour le moment, réessayez plus tard.')).toBeTruthy()
  })
})

describe('« Tout accepter » et validation de la formation (SCRUM-309)', () => {
  it('critère 4 : tous les blocs proposés validés, Formateurs, Tarif et Indicateurs toujours « À compléter »', async () => {
    simuler()
    await ouvrir()
    await importer()
    fireEvent.click(screen.getByRole('button', { name: 'Tout accepter' }))
    expect(screen.getByText('Blocs proposés acceptés')).toBeTruthy()
    expect(screen.getByText('Tous les blocs proposés ont été relus.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Tout accepter' })).toBeNull()
    for (const nom of ['Public et prérequis', 'Objectifs', 'Accessibilité handicap', 'Satisfaction']) expect(tuile(nom).textContent).toContain('✓ Validé')
    expect(tuile('Formateurs').textContent).toBe('FormateursÀ compléter')
    expect(tuile('Tarif et financement').textContent).toBe('Tarif et financementÀ compléter')
    expect(tuile('Indicateurs de résultats').textContent).toBe('Indicateurs de résultatsÀ compléter')
    expect(compteur()).toBe('9 / 13 blocs complétés')
    fireEvent.click(tuile('Indicateurs de résultats'))
    expect(within(bloc()).getByText('L’IA n’invente pas de résultats : indiquez vos résultats déjà mesurés, ou comment ils seront collectés.')).toBeTruthy()
    fireEvent.keyDown(document, { key: 'Escape' })
    // RG6 : Formateurs, Tarif, Indicateurs de résultats et le programme restent à compléter
    fireEvent.click(screen.getByRole('button', { name: 'Valider' }))
    expect(screen.getByText('Encore 4 éléments à relire ou compléter')).toBeTruthy()
  })

  it('critère 3 : « Valider » avec 2 blocs à relire : message, rien n’est envoyé', async () => {
    simuler([PRESQUE_TOUT])
    const avant = (await service.listerFormations()).length
    await ouvrir()
    await importer()
    fireEvent.click(screen.getByRole('button', { name: 'Valider' }))
    expect(screen.getByText('Encore 2 éléments à relire ou compléter')).toBeTruthy()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect((await service.listerFormations()).length).toBe(avant)
  })

  it('critère 6 : tout validé : formation créée et fenêtre « Formation créée ✓ » qui propose le quiz (SCRUM-311)', async () => {
    simuler([PRESQUE_TOUT])
    const router = await ouvrir()
    await importer()
    fireEvent.click(screen.getByRole('button', { name: 'Tout accepter' }))
    fireEvent.click(screen.getByRole('button', { name: 'Valider' }))
    const fenetre = await screen.findByRole('dialog', { name: 'Formation créée ✓' })
    expect(within(fenetre).getByText('« Excel – niveau intermédiaire » est enregistrée et conforme.')).toBeTruthy()
    expect(within(fenetre).getByText(/Voulez-vous que l’IA prépare aussi le/).textContent).toBe('Voulez-vous que l’IA prépare aussi le quiz d’évaluation des acquis à partir des 2 objectifs ?')
    expect(within(fenetre).getByRole('button', { name: '✨ Préparer le quiz' })).toBeTruthy()
    const f = (await service.listerFormations()).find((x) => x.title === 'Excel – niveau intermédiaire')
    expect([f.statut, f.iaARelire, f.iaJournal.map((e) => [e.action, e.blocs])]).toEqual(['validee', [], [['TOUT_ACCEPTER', ['public', 'methodes']]]])
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Plus tard' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/formations'))
  })

  it('brouillon rouvert : marques « à relire » et sources réaffichées', async () => {
    simuler()
    await ouvrir()
    await importer()
    fireEvent.click(tuile('Objectifs'))
    fireEvent.click(within(bloc()).getByRole('button', { name: 'Valider ce bloc' }))
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer en brouillon' }))
    await screen.findByText(/est enregistrée en brouillon/)
    cleanup()
    const f = (await service.listerFormations()).find((x) => x.title === 'Excel – niveau intermédiaire')
    expect(f.iaJournal.map((e) => e.action)).toEqual(['VALIDER_BLOC'])
    await ouvrir(`/formations/${f.id}/modifier`)
    expect(screen.getByText('Blocs proposés par l’IA')).toBeTruthy()
    expect(tuile('Public et prérequis').textContent).toContain('✨ Proposé · à relire')
    expect(tuile('Objectifs').textContent).toContain('✓ Validé')
    expect(screen.getAllByText('✨ Repris du document')).toHaveLength(2)
    // Le document n'est plus en mémoire : pas d'« autre version »
    fireEvent.click(tuile('Public et prérequis'))
    expect(within(bloc()).queryByRole('button', { name: '✨ Proposer une autre version' })).toBeNull()
  })

  it('décompte et remplacement d’un bloc', () => {
    const form = { values: { methodes: ['Exposés'], materiel: ['Salle'], public: ['Salariés'] }, iaSources: { materiel: 'PDF', public: 'PDF' }, iaARelire: [] }
    expect(remplacerBloc(form, 'methodes', AUTRE)).toEqual({ values: { methodes: ['Ateliers', 'Études de cas'], public: ['Salariés'] },
      iaSources: { public: 'PDF', methodes: 'IA' }, iaARelire: ['methodes'] })
    expect(remplacerBloc(form, 'objectifs', AUTRE)).toBeNull()
    expect(elementsARelire({ iaARelire: ['public'] }, [{ id: 'public' }, { id: 'tarif' }, { id: 'resultats' }])).toBe(3)
    expect(messageARelire(1)).toBe('Encore 1 élément à relire ou compléter')
  })
})
