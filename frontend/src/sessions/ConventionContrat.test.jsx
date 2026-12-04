import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { routes } from '../App'
import {
  avertissementContrat, blocageConventionContrat, inscritsParCategorie, messageContratEntreprises, messageContratSalaries,
  messageConventionParticuliers, messageDocumentsFormateurs,
} from './regleEnvoi'
import { SessionDetail } from './SessionDetail'

// Convention (entreprises) et contrat de formation (particuliers) : blocages et avertissement dans le panneau
// « Ajouter un envoi » (création et modification) et à la génération manuelle. Sophie et Lucie sont salariées
// d'Atelier Leroy, Thomas est un particulier, Nadia est formatrice.
const CONVENTION = { type: 'DOCUMENT', reference: 'CONVENTION', nom: 'Convention de formation' }
const CONTRAT = { type: 'DOCUMENT', reference: 'CONTRAT', nom: 'Contrat de formation' }
const SOPHIE = { categorie: 'APPRENANT', id: 11, nom: 'Sophie Leroy', email: 's@x.fr', entreprise: 'Atelier Leroy' }
const THOMAS = { categorie: 'APPRENANT', id: 12, nom: 'Thomas Petit', email: 't@x.fr', entreprise: '' }
const LEROY = { categorie: 'ENTREPRISE', id: 3, nom: 'Atelier Leroy', email: 'rh@leroy.fr' }
const NADIA = { categorie: 'FORMATEUR', id: 1, nom: 'Nadia Haddad', email: 'n@x.fr' }

describe('Règles convention / contrat de formation', () => {
  it('messages : toutes les personnes ou entreprises sont nommées (mêmes textes que le backend)', () => {
    expect(messageConventionParticuliers(['Claire Durand', 'Paul Martin'])).toBe(
      'La convention ne concerne que les entreprises. Pour Claire Durand et Paul Martin, choisissez le contrat de formation.')
    expect(messageContratEntreprises(['DURAND'])).toBe(
      'Le contrat de formation ne concerne que les particuliers. Pour l’entreprise DURAND, choisissez la convention.')
    expect(messageContratEntreprises(['DURAND', 'MARTIN', 'PETIT'])).toContain('Pour les entreprises DURAND, MARTIN et PETIT,')
    expect(messageDocumentsFormateurs(['Bernard Adam'])).toBe('La convention et le contrat de formation ne concernent pas '
      + 'les formateurs. Retirez Bernard Adam des destinataires ou retirez ce document.')
    expect(messageDocumentsFormateurs(['A B', 'C D'], true)).toContain('Retirez A B et C D des destinataires ou retirez ces documents.')
    expect(messageContratSalaries([{ nom: 'Lucie Bernard', entreprise: 'DURAND' }])).toBe(
      'Lucie Bernard est salarié(e) de DURAND : la convention est généralement le bon document. Programmer quand même ?')
    expect(messageContratSalaries([{ nom: 'A B', entreprise: 'DURAND' }, { nom: 'C D', entreprise: 'MARTIN' },
      { nom: 'E F', entreprise: 'DURAND' }], 'Enregistrer')).toBe('A B, C D et E F sont salarié(e)s de DURAND et MARTIN : '
      + 'la convention est généralement le bon document. Enregistrer quand même ?')
  })

  it('blocages : formateur, convention pour un particulier, contrat pour une entreprise ; rien pour les autres documents', () => {
    const bloque = (elements, destinataires) => blocageConventionContrat({ elements, destinataires })
    expect(bloque([CONVENTION, CONTRAT], [SOPHIE, NADIA])).toBe(messageDocumentsFormateurs(['Nadia Haddad'], true))
    expect(bloque([CONVENTION], [SOPHIE, THOMAS, LEROY])).toBe(messageConventionParticuliers(['Thomas Petit']))
    expect(bloque([CONTRAT], [THOMAS, LEROY])).toBe(messageContratEntreprises(['Atelier Leroy']))
    expect(bloque([CONVENTION], [SOPHIE, LEROY])).toBeNull()
    expect(bloque([CONTRAT], [SOPHIE, THOMAS])).toBeNull()
    expect(bloque([{ type: 'DOCUMENT', reference: 'CONVOCATION' }], [THOMAS, LEROY, NADIA])).toBeNull()
    // Envoi modifié pas encore rechargé : entreprise inconnue, pas de blocage hâtif (le serveur contrôle)
    expect(bloque([CONVENTION], [{ ...THOMAS, entreprise: undefined }])).toBeNull()
  })

  it('avertissement : contrat pour des salariés seulement', () => {
    expect(avertissementContrat({ elements: [CONTRAT], destinataires: [SOPHIE, THOMAS] }))
      .toBe(messageContratSalaries([{ nom: 'Sophie Leroy', entreprise: 'Atelier Leroy' }]))
    expect(avertissementContrat({ elements: [CONTRAT], destinataires: [THOMAS] })).toBeNull()
    expect(avertissementContrat({ elements: [CONVENTION], destinataires: [SOPHIE] })).toBeNull()
  })

  it('inscrits : l’entreprise de chaque apprenant vient de l’onglet Entreprises', () => {
    const inscrits = inscritsParCategorie({
      entreprises: [{ id: 3, raison_sociale: 'Atelier Leroy', apprenants: [{ id: 11 }] }, { id: 4, raison_sociale: 'Sans liste' }],
      apprenants: [{ id: 11, prenom: 'Sophie', nom: 'Leroy' }, { id: 12, prenom: 'Thomas', nom: 'Petit' }],
      formateurs: [],
    })
    expect(inscrits.APPRENANT.map((a) => a.entreprise)).toEqual(['Atelier Leroy', ''])
  })
})

// ---- Panneau « Ajouter un envoi » / « Modifier l'envoi » ----
const EXCEL = {
  id: 5, formation_intitule: 'Excel avancé', date_debut: '2026-12-03', date_fin: '2026-12-05', modalite: 'PRESENTIEL',
  lieu: 'Lyon', nombre_places: 8, formateurs: [{ id: 1, prenom: 'Nadia', nom: 'Haddad' }], entreprises: ['Atelier Leroy'],
  nombre_apprenants: 3, nombre_formateurs: 1, nombre_entreprises: 1, nombre_jours: 3,
}
const ENVOI = { id: 1, date: '2026-12-02', heure: '09:00', mode: 'AUTOMATIQUE', elements: [CONVENTION],
  destinataires: [{ categorie: 'ENTREPRISE', id: 3, nom: 'Atelier Leroy', email: 'rh@leroy.fr' }] }
const ok = (json, status = 200) => ({ ok: status < 400, status, json: async () => json })

beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-20T10:00:00+01:00') }) })
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers() })

function simulerBackend() {
  vi.stubGlobal('fetch', vi.fn(async (url, options = {}) => {
    if (url.endsWith('/auth/moi')) return ok({ id: 1, email: 'camille@organisme.fr' })
    if (url.endsWith('/sessions/5/')) return ok(EXCEL)
    if (url.endsWith('/modeles/')) {
      return ok({ modeles: [{ type: 'CONVENTION', nom: 'Convention de formation' }, { type: 'CONTRAT', nom: 'Contrat de formation' }] })
    }
    if (url.includes('/formulaires/')) return ok({ formulaires: [] })
    if (url.endsWith('/sessions/5/entreprises/')) {
      return ok({ entreprises: [{ id: 3, raison_sociale: 'Atelier Leroy', email: 'rh@leroy.fr',
        apprenants: [{ id: 11, prenom: 'Sophie', nom: 'Leroy' }, { id: 13, prenom: 'Lucie', nom: 'Bernard' }] }] })
    }
    if (url.endsWith('/sessions/5/apprenants/')) {
      return ok({ apprenants: [{ id: 11, prenom: 'Sophie', nom: 'Leroy', email: 's@x.fr' },
        { id: 12, prenom: 'Thomas', nom: 'Petit', email: 't@x.fr' }, { id: 13, prenom: 'Lucie', nom: 'Bernard', email: 'l@x.fr' }] })
    }
    if (url.endsWith('/sessions/5/formateurs/')) return ok({ formateurs: [{ id: 1, prenom: 'Nadia', nom: 'Haddad', email: 'n@x.fr' }] })
    if (url.endsWith('/sessions/5/envois/') && options.method === 'POST') {
      return ok({ id: 2, ...JSON.parse(options.body), elements: [CONTRAT] }, 201)
    }
    if (url.endsWith('/sessions/5/envois/1/') && options.method === 'PUT') {
      return ok({ ...ENVOI, ...JSON.parse(options.body), elements: [CONTRAT] })
    }
    if (url.endsWith('/sessions/5/envois/')) return ok({ envois: [ENVOI] })
    return ok([])
  }))
}
const ecritures = () => fetch.mock.calls.filter(([, o]) => ['POST', 'PUT'].includes(o?.method))

async function ouvrir(modifier = false) {
  simulerBackend()
  render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/sessions/5'] })} />)
  fireEvent.click(await screen.findByRole('tab', { name: 'Documents' }))
  await screen.findByRole('heading', { name: /Envois programmés/ })
  fireEvent.click(screen.getByRole('button', { name: modifier ? 'Modifier l’envoi du 02/12/2026 à 09:00' : '+ Ajouter un document' }))
  const panneau = await screen.findByRole('dialog', { name: modifier ? 'Modifier l’envoi' : 'Ajouter un envoi' })
  await within(panneau).findByRole('heading', { name: /Quoi/ })
  return panneau
}
function choisirDocument(panneau, nom) {
  const recherche = within(panneau).queryByRole('searchbox', { name: /document ou un questionnaire/ })
  if (!recherche) fireEvent.click(within(panneau).getByRole('button', { name: '+ Ajouter un autre document ou questionnaire' }))
  fireEvent.change(within(panneau).getByRole('searchbox', { name: /document ou un questionnaire/ }), { target: { value: nom.slice(0, 5) } })
  fireEvent.click(within(panneau).getByRole('button', { name: new RegExp(`^${nom}`) }))
}
function cocher(panneau, categorie, ...noms) {
  const caseCategorie = within(panneau).getByRole('checkbox', { name: new RegExp(`^${categorie}`) })
  if (!caseCategorie.checked) fireEvent.click(caseCategorie)
  const liste = within(panneau).getByRole('list', { name: categorie })
  for (const nom of noms) fireEvent.click(within(within(liste).getByText(nom).closest('li')).getByRole('checkbox'))
}
function completer(panneau) {
  fireEvent.click(within(panneau).getByRole('button', { name: /^Veille/ }))
  fireEvent.click(within(panneau).getByRole('radio', { name: 'Automatique' }))
}

describe('Panneau « Ajouter un envoi » : convention et contrat de formation', () => {
  it('convention pour un particulier : message qui le nomme, rien n’est enregistré', async () => {
    const panneau = await ouvrir()
    choisirDocument(panneau, 'Convention')
    cocher(panneau, 'Apprenants', 'Sophie Leroy', 'Thomas Petit')
    expect(within(panneau).getByRole('alert').textContent).toBe(messageConventionParticuliers(['Thomas Petit']))
    completer(panneau)
    fireEvent.click(within(panneau).getByRole('button', { name: 'Programmer' }))
    expect(ecritures()).toHaveLength(0)
  })

  it('contrat pour une entreprise, puis convention et contrat pour un formateur : bloqués', async () => {
    const panneau = await ouvrir()
    choisirDocument(panneau, 'Contrat')
    cocher(panneau, 'Entreprises', 'Atelier Leroy')
    expect(within(panneau).getByRole('alert').textContent).toBe(messageContratEntreprises(['Atelier Leroy']))
    choisirDocument(panneau, 'Convention')
    cocher(panneau, 'Formateurs', 'Nadia Haddad')
    expect(within(panneau).getByRole('alert').textContent).toBe(messageDocumentsFormateurs(['Nadia Haddad'], true))
  })

  it('contrat pour des salariés : avertissement ; « Annuler » garde la saisie, confirmer programme l’envoi', async () => {
    const panneau = await ouvrir()
    choisirDocument(panneau, 'Contrat')
    cocher(panneau, 'Apprenants', 'Sophie Leroy', 'Lucie Bernard', 'Thomas Petit')
    expect(within(panneau).queryByRole('alert')).toBeNull()
    completer(panneau)
    fireEvent.click(within(panneau).getByRole('button', { name: 'Programmer' }))
    const avertissement = await screen.findByRole('dialog', { name: 'Contrat de formation pour un salarié' })
    expect(within(avertissement).getByText('Sophie Leroy et Lucie Bernard sont salarié(e)s de Atelier Leroy : la convention est '
      + 'généralement le bon document. Programmer quand même ?')).toBeTruthy()
    fireEvent.click(within(avertissement).getByRole('button', { name: 'Annuler' }))
    expect(screen.queryByRole('dialog', { name: 'Contrat de formation pour un salarié' })).toBeNull()
    expect(ecritures()).toHaveLength(0)
    expect(within(panneau).getByRole('radio', { name: 'Automatique' }).checked).toBe(true) // saisie intacte
    expect(within(panneau).getAllByRole('checkbox', { checked: true }).length).toBeGreaterThan(3)
    fireEvent.click(within(panneau).getByRole('button', { name: 'Programmer' }))
    fireEvent.click(within(await screen.findByRole('dialog', { name: 'Contrat de formation pour un salarié' }))
      .getByRole('button', { name: 'Programmer quand même' }))
    await waitFor(() => expect(ecritures()).toHaveLength(1))
    expect(JSON.parse(ecritures()[0][1].body).destinataires.map((d) => d.id)).toEqual([11, 13, 12])
  })

  it('en modification : mêmes règles, avertissement « Enregistrer quand même ? »', async () => {
    const panneau = await ouvrir(true)
    fireEvent.click(within(panneau).getByRole('button', { name: 'Retirer Convention de formation' }))
    choisirDocument(panneau, 'Contrat')
    expect(within(panneau).getByRole('alert').textContent).toBe(messageContratEntreprises(['Atelier Leroy']))
    cocher(panneau, 'Entreprises', 'Atelier Leroy') // décoche l'entreprise
    cocher(panneau, 'Apprenants', 'Sophie Leroy')
    fireEvent.click(within(panneau).getByRole('button', { name: 'Enregistrer' }))
    const avertissement = await screen.findByRole('dialog', { name: 'Contrat de formation pour un salarié' })
    expect(within(avertissement).getByText(/Sophie Leroy est salarié\(e\) de Atelier Leroy .* Enregistrer quand même \?$/)).toBeTruthy()
    fireEvent.click(within(avertissement).getByRole('button', { name: 'Enregistrer quand même' }))
    await waitFor(() => expect(ecritures()).toHaveLength(1))
    expect(ecritures()[0][1].method).toBe('PUT')
  })
})

// ---- Génération manuelle (page de la SCRUM-220, gardée pour le futur onglet Documents) ----
const routes220 = routes.map((r) => (r.children
  ? { ...r, children: r.children.map((c) => (c.path === '/sessions/:id' ? { ...c, element: <SessionDetail /> } : c)) }
  : r))

function simulerGeneration(entreprises) {
  vi.stubGlobal('fetch', vi.fn(async (url, options = {}) => {
    if (url.endsWith('/auth/moi')) return ok({ id: 1, email: 'camille@organisme.fr' })
    if (url.endsWith('/sessions/5/documents/')) {
      return ok({ session: { id: 5, formation: 'Excel', date_debut: '2026-11-21', date_fin: '2026-11-22', modalite: 'PRESENTIEL',
        lieu: 'Lyon', formateurs: [] }, documents: [{ type: 'CONTRAT', nom: 'Contrat de formation', source: 'GENERIQUE', generes: [] }] })
    }
    if (url.endsWith('/sessions/5/entreprises/')) return entreprises
    if (url.endsWith('/generer') && options.method === 'POST') return ok({ type: 'CONTRAT', source: 'GENERIQUE', nombre: 3 }, 201)
    return ok([])
  }))
  render(<RouterProvider router={createMemoryRouter(routes220, { initialEntries: ['/sessions/5'] })} />)
}
const generations = () => fetch.mock.calls.filter(([, o]) => o?.method === 'POST')

describe('Génération manuelle du contrat de formation', () => {
  it('apprenants salariés : avertissement, « Annuler » ne génère rien, « Générer quand même » génère pour tous', async () => {
    simulerGeneration(ok({ entreprises: [{ id: 3, raison_sociale: 'DURAND', apprenants: [{ id: 13, prenom: 'Lucie', nom: 'Bernard' }] }] }))
    fireEvent.click(await screen.findByRole('button', { name: 'Générer' }))
    const avertissement = await screen.findByRole('dialog', { name: 'Contrat de formation pour un salarié' })
    expect(within(avertissement).getByText('Lucie Bernard est salarié(e) de DURAND : la convention est généralement le bon '
      + 'document. Générer quand même ?')).toBeTruthy()
    fireEvent.click(within(avertissement).getByRole('button', { name: 'Annuler' }))
    expect(generations()).toHaveLength(0)
    fireEvent.click(screen.getByRole('button', { name: 'Générer' }))
    fireEvent.click(within(await screen.findByRole('dialog', { name: 'Contrat de formation pour un salarié' }))
      .getByRole('button', { name: 'Générer quand même' }))
    await waitFor(() => expect(generations()).toHaveLength(1))
  })

  it('que des particuliers : générés sans avertissement ; entreprises illisibles : message d’erreur', async () => {
    simulerGeneration(ok({ entreprises: [] }))
    fireEvent.click(await screen.findByRole('button', { name: 'Générer' }))
    await waitFor(() => expect(generations()).toHaveLength(1))
    cleanup()
    simulerGeneration(ok({ code: 'ERREUR', detail: 'Service indisponible' }, 500))
    fireEvent.click(await screen.findByRole('button', { name: 'Générer' }))
    expect((await screen.findByRole('alert')).textContent).toBe('Service indisponible')
    expect(generations()).toHaveLength(0)
  })
})
