import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { routes } from '../App'

// SCRUM-205 « Importer un document pour un envoi » : backend simulé. Un fichier d'un autre centre est refusé par le
// backend (CA6 : test_envois.py) ; un fichier importé n'est pas dans la Bibliothèque (CA5 : GET /modeles/ et
// /formulaires/ ne lisent pas la table des fichiers importés, test_envois.py)
const EXCEL = {
  id: 5, formation_intitule: 'Excel avancé', date_debut: '2026-12-03', date_fin: '2026-12-05', modalite: 'PRESENTIEL',
  lieu: 'Lyon', nombre_places: 8, formateurs: [], entreprises: [], nombre_apprenants: 1, nombre_formateurs: 0,
  nombre_entreprises: 0, nombre_jours: 3,
}
const ENVOI = {
  id: 7, date: '2026-12-02', heure: '09:00', mode: 'AUTOMATIQUE', destinataires: [{ categorie: 'APPRENANT', id: 11, nom: 'S', email: 's@b.fr' }],
  elements: [{ type: 'FICHIER', reference: '1', nom: 'programme.pdf' }, { type: 'FICHIER', reference: '2', nom: 'photo.png' },
    { type: 'FICHIER', reference: '3', nom: 'convention.docx' }],
}
const ELEMENTS = {
  1: { type: 'FICHIER', nom: 'programme.pdf', format: 'pdf', importe: false, contenu: null, variables: [] },
  2: { type: 'FICHIER', nom: 'photo.png', format: 'png', importe: false, contenu: null, variables: [] },
  3: { type: 'FICHIER', nom: 'convention.docx', format: 'docx', importe: true, contenu: null, variables: [] },
}
const ok = (json, status = 200) => ({ ok: status < 400, status, json: async () => json, blob: async () => new Blob(['x']) })
const fichier = (nom, taille = 2 * 1024 * 1024) => {
  const f = new File(['x'], nom)
  Object.defineProperty(f, 'size', { value: taille })
  return f
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-20T10:00:00+01:00') })
  URL.createObjectURL = vi.fn(() => 'blob:fichier')
  URL.revokeObjectURL = vi.fn()
})
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers() })

function simulerBackend(envois = []) {
  let suivant = 40
  vi.stubGlobal('fetch', vi.fn(async (url, options = {}) => {
    if (url.endsWith('/auth/moi')) return ok({ id: 1, email: 'camille@organisme.fr' })
    if (url.endsWith('/sessions/5/')) return ok(EXCEL)
    if (url.endsWith('/sessions/5/envois/fichiers/')) {
      const f = options.body.get('fichier')
      suivant += 1
      return ok({ id: suivant, nom: f.name, format: f.name.split('.').pop(), taille: f.size }, 201)
    }
    if (url.endsWith('/sessions/5/envois/') && options.method === 'POST') {
      const corps = JSON.parse(options.body)
      return ok({ id: 99, ...corps, elements: corps.elements.map((e) => ({ ...e, nom: e.reference })), destinataires: [] }, 201)
    }
    if (url.endsWith('/sessions/5/envois/')) return ok({ envois })
    const element = url.match(/\/envois\/7\/elements\/(\d)\/$/)
    if (element) return ok(ELEMENTS[element[1]])
    if (/\/elements\/\d\/fichier$/.test(url)) return ok(null)
    if (url.endsWith('/modeles/')) return ok({ modeles: [{ type: 'CONVOCATION', nom: 'Convocation', statut: 'ORIGINE' }] })
    if (url.includes('/formulaires/')) return ok({ formulaires: [] })
    if (url.endsWith('/sessions/5/apprenants/')) return ok({ apprenants: [{ id: 11, prenom: 'Sophie', nom: 'Leroy', email: 's@b.fr' }] })
    if (url.endsWith('/sessions/5/entreprises/')) return ok({ entreprises: [] })
    if (url.endsWith('/sessions/5/formateurs/')) return ok({ formateurs: [] })
    return ok([])
  }))
}

async function ouvrirPanneau() {
  simulerBackend()
  render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/sessions/5'] })} />)
  fireEvent.click(await screen.findByRole('tab', { name: 'Documents' }))
  fireEvent.click(await screen.findByRole('button', { name: '+ Ajouter un document' }))
  const panneau = await screen.findByRole('dialog', { name: 'Ajouter un envoi' })
  await within(panneau).findByRole('heading', { name: /Quoi/ })
  return panneau
}
const choisirFichiers = (panneau, fichiers) => fireEvent.change(within(panneau).getByTestId('pe-fichiers'), { target: { files: fichiers } })
const choisis = (panneau) => {
  const liste = within(panneau).queryByRole('list', { name: 'Documents et questionnaires choisis' })
  return liste ? within(liste).getAllByRole('listitem').map((l) => l.textContent) : []
}
const imports = () => fetch.mock.calls.filter(([u, o]) => u.endsWith('/envois/fichiers/') && o?.method === 'POST')

describe('Importer un document pour un envoi (SCRUM-205)', () => {
  it('« Importer un document » est actif et ouvre le sélecteur (PDF, Word, JPG, PNG, plusieurs fichiers)', async () => {
    const panneau = await ouvrirPanneau()
    const bouton = within(panneau).getByRole('button', { name: 'Importer un document' })
    expect(bouton.disabled).toBe(false)
    const selecteur = within(panneau).getByTestId('pe-fichiers')
    const clic = vi.spyOn(selecteur, 'click')
    fireEvent.click(bouton)
    expect(clic).toHaveBeenCalled()
    expect([selecteur.multiple, selecteur.accept]).toEqual([true, '.pdf,.doc,.docx,.jpg,.jpeg,.png'])
  })

  it('CA1 : PDF de 2 Mo choisi -> il s’affiche dans l’étape 1 avec « envoyé tel quel »', async () => {
    const panneau = await ouvrirPanneau()
    choisirFichiers(panneau, [fichier('programme.pdf')])
    await waitFor(() => expect(choisis(panneau)).toEqual(['programme.pdfenvoyé tel quel']))
    expect(imports()).toHaveLength(1)
    expect(within(panneau).getByRole('button', { name: 'Retirer programme.pdf' })).toBeTruthy()
    expect(within(panneau).getByRole('heading', { name: /À qui/ })).toBeTruthy()
  })

  it('CA2 : deux fichiers choisis en une fois -> les deux dans l’étape 1', async () => {
    const panneau = await ouvrirPanneau()
    choisirFichiers(panneau, [fichier('programme.pdf'), fichier('photo.JPG')])
    await waitFor(() => expect(choisis(panneau)).toEqual(['programme.pdfenvoyé tel quel', 'photo.JPGenvoyé tel quel']))
  })

  it('CA4 : plus de 10 Mo ou autre format -> message qui nomme le fichier, rien n’est importé ; les autres le sont', async () => {
    const panneau = await ouvrirPanneau()
    choisirFichiers(panneau, [fichier('gros.pdf', 10 * 1024 * 1024 + 1), fichier('image.gif'), fichier('bon.docx')])
    await waitFor(() => expect(choisis(panneau)).toEqual(['bon.docxenvoyé tel quel']))
    expect([...within(panneau).getByRole('alert').querySelectorAll('p')].map((p) => p.textContent)).toEqual([
      '"gros.pdf" : Ce fichier dépasse 10 Mo.',
      '"image.gif" : Format non accepté. Utilisez un PDF, un Word ou une image.',
    ])
    expect(imports()).toHaveLength(1)
  })

  it('CA3 : fichier importé et document de la Bibliothèque, « Programmer » -> un seul envoi avec les deux', async () => {
    const panneau = await ouvrirPanneau()
    choisirFichiers(panneau, [fichier('programme.pdf')])
    await waitFor(() => expect(choisis(panneau)).toHaveLength(1))
    fireEvent.click(within(panneau).getByRole('button', { name: '+ Ajouter un autre document' }))
    fireEvent.change(within(panneau).getByRole('searchbox', { name: /Rechercher un document/ }), { target: { value: 'conv' } })
    fireEvent.click(within(panneau).getByRole('button', { name: /^Convocation/ }))
    fireEvent.click(within(panneau).getByRole('checkbox', { name: /^Apprenants/ }))
    fireEvent.click(within(within(panneau).getByRole('list', { name: 'Apprenants' })).getByRole('checkbox'))
    fireEvent.click(within(panneau).getByRole('button', { name: 'Veille' }))
    fireEvent.click(within(panneau).getByRole('radio', { name: 'Automatique' }))
    fireEvent.click(within(panneau).getByRole('button', { name: 'Programmer' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Ajouter un envoi' })).toBeNull())
    const envois = fetch.mock.calls.filter(([u, o]) => u.endsWith('/sessions/5/envois/') && o?.method === 'POST')
    expect(envois).toHaveLength(1)
    expect(JSON.parse(envois[0][1].body).elements).toEqual([{ type: 'FICHIER', reference: '41' }, { type: 'DOCUMENT', reference: 'CONVOCATION' }])
  })
})

describe('Ouvrir un fichier importé depuis la frise (SCRUM-205, comme SCRUM-207)', () => {
  async function ouvrirFrise() {
    simulerBackend([ENVOI])
    render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/sessions/5'] })} />)
    fireEvent.click(await screen.findByRole('tab', { name: 'Documents' }))
    await screen.findByRole('heading', { name: 'Envois programmés · 1 envoi' })
  }

  it('PDF affiché tel quel dans la fenêtre de lecture', async () => {
    await ouvrirFrise()
    fireEvent.click(screen.getByRole('button', { name: 'programme.pdf' }))
    const f = await screen.findByRole('dialog', { name: 'programme.pdf' })
    expect((await within(f).findByTitle('programme.pdf')).getAttribute('src')).toBe('blob:fichier')
  })

  it('image affichée telle quelle', async () => {
    await ouvrirFrise()
    fireEvent.click(screen.getByRole('button', { name: 'photo.png' }))
    const f = await screen.findByRole('dialog', { name: 'photo.png' })
    expect((await within(f).findByRole('img', { name: 'photo.png' })).getAttribute('src')).toBe('blob:fichier')
  })

  it('Word importé téléchargé au lieu d’être affiché', async () => {
    await ouvrirFrise()
    fireEvent.click(screen.getByRole('button', { name: 'convention.docx' }))
    await waitFor(() => expect(fetch.mock.calls.some(([u]) => /\/elements\/3\/fichier$/.test(u))).toBe(true))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'convention.docx' })).toBeNull())
  })
})
