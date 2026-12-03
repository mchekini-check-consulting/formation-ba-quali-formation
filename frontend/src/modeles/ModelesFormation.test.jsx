import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { routes } from '../App'

// SCRUM-219 « Consulter et rétablir les modèles d'une formation » (RG7, RG14, RG18, RG19), évolution SCRUM-247 (dossier
// sans étiquette ni texte, pas de dossier vide, « Rétablir le document type » dans « Voir le document type ») :
// GET /formations/<id>/modeles/, GET / PUT /formations/<id>/modeles/<type>/ et POST .../reinitialiser simulés
const VARIABLES = [{ code: 'apprenant_nom', libelle: 'Nom' }]
const CATALOGUE = [{ code: 'apprenant_nom', libelle: 'Nom', categorie: 'Apprenant', exemple: 'Martin' }]
const EXCEL = { id: 7, intitule: 'Excel intermédiaire' }
const AGILE = { id: 8, intitule: 'Gestion de projet agile' }
const CONVOCATION = {
  id: 1, formation: EXCEL, type: 'CONVOCATION', nom: 'Convocation', statut: 'FORMATION', nom_fichier_importe: null, identique_generique: false,
  contenu: '<h1>CONVOCATION EXCEL</h1><p>Bonjour {{apprenant_nom}}</p>', variables: VARIABLES,
}
const GENERIQUE = { type: 'CONVOCATION', nom: 'Convocation', statut: 'PERSONNALISE', contenu: '<h1>CONVOCATION GÉNÉRIQUE</h1>', variables: [] }
const ok = (json, status = 200) => ({ ok: status < 400, status, json: async () => json })

// RG19 : « Rétablir » renvoie le modèle de la formation avec le contenu du modèle générique actuel
const RETABLI = { ...CONVOCATION, contenu: '<h1>CONVOCATION GÉNÉRIQUE</h1>', variables: [], identique_generique: true }

function simulerBackend({ modele = CONVOCATION, retablir = () => ok(RETABLI), enregistrer } = {}) {
  const fetchMock = vi.fn(async (url, options = {}) => {
    if (/\/formations\/\d+\/formulaires\/$/.test(url)) return ok({ formulaires: [] }) // SCRUM-240 : aucune copie
    if (url.endsWith('/auth/moi')) return ok({ id: 1, email: 'camille@organisme.fr' })
    if (url.endsWith('/variables/')) return ok(CATALOGUE)
    if (url.endsWith('/formations/7/modeles/')) return ok({ formation: EXCEL, modeles: [modele] })
    if (url.endsWith('/formations/8/modeles/')) return ok({ formation: AGILE, modeles: [] })
    if (url.endsWith('/bibliotheque/')) return ok({ formations: [EXCEL] })
    if (url.endsWith('/formations/99/modeles/')) return ok({ code: 'FORMATION_INTROUVABLE', detail: 'Formation introuvable' }, 404)
    if (url.endsWith('/formations/7/modeles/CONVOCATION/reinitialiser') && options.method === 'POST') return retablir()
    if (url.endsWith('/formations/7/modeles/CONVOCATION/')) {
      if (options.method === 'PUT') return enregistrer ? enregistrer() : ok({ ...modele, contenu: JSON.parse(options.body).contenu })
      return ok(modele)
    }
    if (url.endsWith('/formations/7/modeles/convocation/')) return ok(modele)
    if (url.endsWith('/modeles/CONVOCATION')) return ok(GENERIQUE)
    return ok([])
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}
const ecritures = (fetchMock) => fetchMock.mock.calls.filter(([, o]) => ['PUT', 'POST', 'DELETE'].includes(o?.method))

let telecharges
beforeAll(() => {
  const vide = () => ({ length: 0, item: () => null, [Symbol.iterator]: [][Symbol.iterator] })
  Range.prototype.getClientRects ??= vide
  Range.prototype.getBoundingClientRect ??= () => new DOMRect()
})
beforeEach(() => {
  telecharges = []
  URL.createObjectURL = vi.fn(() => 'blob:word')
  URL.revokeObjectURL = vi.fn()
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function clic() { telecharges.push(this.download) })
})
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

function afficher(adresse) {
  const router = createMemoryRouter(routes, { initialEntries: [adresse] })
  render(<RouterProvider router={router} />)
  return router
}
async function ouvrirDossier(options) {
  const fetchMock = simulerBackend(options)
  const router = afficher('/bibliotheque/formations/7')
  const carte = await screen.findByRole('article', { name: 'Convocation' })
  return { fetchMock, router, carte }
}
async function ouvrirEditeur(options) {
  const fetchMock = simulerBackend(options)
  const router = afficher('/bibliotheque/formations/7/convocation')
  await screen.findByRole('textbox', { name: 'Convocation' })
  return { fetchMock, router }
}
const editeur = () => screen.getByRole('textbox', { name: 'Convocation' })
const MODELE_GENERIQUE = /mod[eè]les? g[ée]n[ée]riques?/i // SCRUM-234 CA5 : « document type » partout à l'écran
// SCRUM-247 : textes retirés du dossier d'une formation (RG4, RG18 bis, RG39 bis)
const TEXTES_RETIRES = /Modèle de la formation|Identique au document type|Différent du document type|Document type appliqué/

describe('Dossier d’une formation (SCRUM-219)', () => {
  it('RG-M34 (remplace SCRUM-247 RG60) : dossier sans élément propre : message et bouton « Créer un document »', async () => {
    simulerBackend()
    const router = afficher('/bibliotheque/formations/8')
    expect(await screen.findByText('Aucun document propre à cette formation')).toBeTruthy()
    expect(router.state.location.pathname).toBe('/bibliotheque/formations/8')
    expect(screen.getAllByRole('button', { name: /Créer un document/ })).toHaveLength(1)
  })

  it('SCRUM-247 CA1 / RG4 / RG18 : seulement la carte « Convocation », sans étiquette ni « Document type appliqué » ; pas de « Dupliquer » (RG14)', async () => {
    const { carte } = await ouvrirDossier()
    expect(screen.getAllByRole('article')).toHaveLength(1)
    expect(within(carte).getByText('CONVOCATION EXCEL')).toBeTruthy() // miniature du vrai document
    expect(carte.querySelector('.mod-statut-pastille')).toBeNull()
    expect(document.querySelector('main, .modeles').textContent).not.toMatch(TEXTES_RETIRES)
    expect(screen.getByRole('navigation', { name: 'Fil d\'Ariane' }).textContent).toBe('Bibliothèque › Excel intermédiaire')
    expect(screen.queryByRole('button', { name: 'Dupliquer' })).toBeNull()
  })

  it('SCRUM-247 CA2 / RG18 bis : convocation identique au document type : pas de lien « Rétablir le document type »', async () => {
    const { carte } = await ouvrirDossier({ modele: { ...CONVOCATION, identique_generique: true } })
    expect(within(carte).queryByRole('button', { name: 'Rétablir le document type' })).toBeNull()
    expect(carte.textContent).not.toMatch(TEXTES_RETIRES)
  })

  it('SCRUM-247 CA3 / RG18 bis : convocation modifiée : le lien « Rétablir le document type » apparaît, sans texte « Différent »', async () => {
    const { carte } = await ouvrirDossier()
    expect(within(carte).getByRole('button', { name: 'Rétablir le document type' })).toBeTruthy()
    expect(carte.textContent).not.toMatch(TEXTES_RETIRES)
  })

  it('RG7 : un clic sur le modèle de la formation l’ouvre directement dans l’éditeur', async () => {
    const { router, carte } = await ouvrirDossier()
    fireEvent.click(within(carte).getByRole('link', { name: 'Convocation' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/bibliotheque/formations/7/convocation'))
    expect(await screen.findByRole('textbox', { name: 'Convocation' })).toBeTruthy()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('SCRUM-247 CA4 / RG19 : « Rétablir le document type » + confirmation : la carte reste, avec le contenu du document type, et le lien disparaît', async () => {
    const { fetchMock, carte } = await ouvrirDossier()
    fireEvent.click(within(carte).getByRole('button', { name: 'Rétablir le document type' }))
    const fenetre = await screen.findByRole('dialog', { name: 'Rétablir le document type ?' })
    expect(within(fenetre).getByText('Le contenu du modèle de la formation « Excel intermédiaire » (convocation) sera remplacé par le document type actuel. Le modèle reste dans le dossier de la formation. Les documents déjà générés ne sont pas modifiés.')).toBeTruthy()
    expect(within(fenetre).getByRole('button', { name: 'Annuler' })).toBeTruthy()
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Rétablir le document type' }))
    expect(await screen.findByText('Contenu du document type rétabli pour la formation « Excel intermédiaire ».')).toBeTruthy()
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    // La carte reste dans le dossier, sa miniature montre le document type
    const apres = screen.getByRole('article', { name: 'Convocation' })
    expect(within(apres).getByText('CONVOCATION GÉNÉRIQUE')).toBeTruthy()
    expect(within(apres).queryByText('CONVOCATION EXCEL')).toBeNull()
    // RG18 bis : maintenant identique au document type, le lien « Rétablir » disparaît
    expect(within(apres).queryByRole('button', { name: 'Rétablir le document type' })).toBeNull()
    expect(apres.textContent).not.toMatch(TEXTES_RETIRES)
    const [[adresse, options]] = ecritures(fetchMock)
    expect(adresse).toMatch(/\/formations\/7\/modeles\/CONVOCATION\/reinitialiser$/)
    expect(options.method).toBe('POST')
  })

  it('CA4 : avec d’autres modèles, seul le document rétabli change', async () => {
    const fetchMock = simulerBackend()
    const contrat = { ...CONVOCATION, id: 2, type: 'CONTRAT', nom: 'Contrat de formation', contenu: '<h1>CONTRAT EXCEL</h1>' }
    fetchMock.mockImplementation(async (url, options = {}) => {
      if (/\/formations\/\d+\/formulaires\/$/.test(url)) return ok({ formulaires: [] }) // SCRUM-240 : aucune copie
      if (url.endsWith('/auth/moi')) return ok({ id: 1, email: 'camille@organisme.fr' })
      if (url.endsWith('/formations/7/modeles/')) {
        return ok({ formation: EXCEL, modeles: [contrat, CONVOCATION] })
      }
      if (options.method === 'POST') return ok(RETABLI)
      return ok([])
    })
    afficher('/bibliotheque/formations/7')
    const carte = await screen.findByRole('article', { name: 'Convocation' })
    fireEvent.click(within(carte).getByRole('button', { name: 'Rétablir le document type' }))
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Rétablir le document type' }))
    await waitFor(() => expect(within(screen.getByRole('article', { name: 'Convocation' })).getByText('CONVOCATION GÉNÉRIQUE')).toBeTruthy())
    expect(within(screen.getByRole('article', { name: 'Contrat de formation' })).getByText('CONTRAT EXCEL')).toBeTruthy()
  })

  it('CA5 : « Annuler » ne modifie rien', async () => {
    const { fetchMock, carte } = await ouvrirDossier()
    fireEvent.click(within(carte).getByRole('button', { name: 'Rétablir le document type' }))
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Annuler' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(screen.getByRole('article', { name: 'Convocation' })).toBeTruthy()
    expect(ecritures(fetchMock)).toHaveLength(0)
  })

  it('échec du rétablissement : message dans la fenêtre, la carte reste', async () => {
    const { carte } = await ouvrirDossier({ retablir: () => ok({ code: 'ERREUR', detail: 'Le modèle n’a pas pu être rétabli.' }, 500) })
    fireEvent.click(within(carte).getByRole('button', { name: 'Rétablir le document type' }))
    const fenetre = await screen.findByRole('dialog')
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Rétablir le document type' }))
    expect((await within(fenetre).findByRole('alert')).textContent).toBe('Le modèle n’a pas pu être rétabli.')
    expect(within(screen.getByRole('article', { name: 'Convocation' })).getByText('CONVOCATION EXCEL')).toBeTruthy()
  })

  it('formation d’un autre organisme (404) : message', async () => {
    simulerBackend()
    afficher('/bibliotheque/formations/99')
    expect(await screen.findByText(/Formation introuvable/)).toBeTruthy()
  })

  it('CA5 (SCRUM-234) : dossier, fenêtre « Rétablir le document type ? », éditeur et « Voir le document type » : jamais « modèle générique »', async () => {
    const { carte } = await ouvrirDossier()
    expect(document.body.textContent).not.toMatch(MODELE_GENERIQUE)
    fireEvent.click(within(carte).getByRole('button', { name: 'Rétablir le document type' }))
    expect((await screen.findByRole('dialog')).textContent).not.toMatch(MODELE_GENERIQUE)
    cleanup()

    await ouvrirEditeur()
    expect(document.body.textContent).not.toMatch(MODELE_GENERIQUE)
    fireEvent.click(screen.getByRole('button', { name: 'Voir le document type' }))
    await within(await screen.findByRole('dialog', { name: 'Convocation · Document type' })).findByRole('article')
    expect(document.body.textContent).not.toMatch(MODELE_GENERIQUE)
  })
})

describe('Éditeur d’un modèle de la formation (SCRUM-219)', () => {
  it('RG7 : en-tête de la formation, « Voir le document type » à la place de « Voir le modèle d’origine », pas de bandeau', async () => {
    await ouvrirEditeur()
    expect(editeur().textContent).toContain('CONVOCATION EXCEL')
    expect(screen.queryByText(/Il remplace le document type/)).toBeNull() // SCRUM-244 RG39 bis
    expect(screen.getByRole('navigation', { name: 'Fil d\'Ariane' }).textContent).toBe('Bibliothèque › Excel intermédiaire › Convocation')
    expect(screen.queryByRole('button', { name: 'Voir le modèle d’origine' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Voir le document type' })).toBeTruthy()
    expect(screen.queryByRole('status')).toBeNull()
    expect(screen.getByRole('complementary', { name: 'Variables' })).toBeTruthy()
  })

  it('« Voir le document type » (maquette SCRUM-247-3) : le document type en lecture seule, « Fermer » ne change rien', async () => {
    const { fetchMock } = await ouvrirEditeur()
    fireEvent.click(screen.getByRole('button', { name: 'Voir le document type' }))
    const fenetre = await screen.findByRole('dialog', { name: 'Convocation · Document type' })
    expect(within(fenetre).queryByText('Lecture seule. Rien n’est modifié.')).toBeNull() // RG39 bis
    const document = await within(fenetre).findByRole('article', { name: 'Convocation · Document type' })
    expect(document.textContent).toContain('CONVOCATION GÉNÉRIQUE')
    expect(document.querySelector('[contenteditable="true"]')).toBeNull()
    fireEvent.click(within(fenetre).getAllByRole('button', { name: 'Fermer' })[1])
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(ecritures(fetchMock)).toHaveLength(0)
  })

  it('SCRUM-247 RG39 : document identique au document type : la fenêtre ne propose pas « Rétablir le document type »', async () => {
    await ouvrirEditeur({ modele: { ...CONVOCATION, identique_generique: true } })
    fireEvent.click(screen.getByRole('button', { name: 'Voir le document type' }))
    const fenetre = await screen.findByRole('dialog', { name: 'Convocation · Document type' })
    await within(fenetre).findByRole('article')
    expect(within(fenetre).queryByRole('button', { name: 'Rétablir le document type' })).toBeNull()
  })

  it('SCRUM-247 RG39 : identique, puis modifié dans l’éditeur sans enregistrer : la fenêtre propose « Rétablir le document type »', async () => {
    await ouvrirEditeur({ modele: { ...CONVOCATION, identique_generique: true } })
    act(() => { editeur().editor.commands.insertContent(' AJOUT') })
    fireEvent.click(screen.getByRole('button', { name: 'Voir le document type' }))
    const fenetre = await screen.findByRole('dialog', { name: 'Convocation · Document type' })
    expect(within(fenetre).getByRole('button', { name: 'Rétablir le document type' })).toBeTruthy()
  })

  it('SCRUM-247 RG39 / RG19 : « Voir le document type » › « Rétablir le document type » › confirmation : l’éditeur montre le document type', async () => {
    const { fetchMock } = await ouvrirEditeur()
    fireEvent.click(screen.getByRole('button', { name: 'Voir le document type' }))
    const fenetre = await screen.findByRole('dialog', { name: 'Convocation · Document type' })
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Rétablir le document type' }))
    const confirmation = await screen.findByRole('dialog', { name: 'Rétablir le document type ?' })
    expect(ecritures(fetchMock)).toHaveLength(0) // rien avant la confirmation
    fireEvent.click(within(confirmation).getByRole('button', { name: 'Rétablir le document type' }))
    expect(await screen.findByText('Contenu du document type rétabli pour la formation « Excel intermédiaire ».')).toBeTruthy()
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await waitFor(() => expect(editeur().textContent).toContain('CONVOCATION GÉNÉRIQUE'))
    const [[adresse, options]] = ecritures(fetchMock)
    expect(adresse).toMatch(/\/formations\/7\/modeles\/CONVOCATION\/reinitialiser$/)
    expect(options.method).toBe('POST')
    // Maintenant identique : la fenêtre ne propose plus « Rétablir le document type »
    fireEvent.click(screen.getByRole('button', { name: 'Voir le document type' }))
    const encore = await screen.findByRole('dialog', { name: 'Convocation · Document type' })
    expect(within(encore).queryByRole('button', { name: 'Rétablir le document type' })).toBeNull()
  })

  it('SCRUM-247 RG39 : « Annuler » dans la confirmation ne change rien', async () => {
    const { fetchMock } = await ouvrirEditeur()
    fireEvent.click(screen.getByRole('button', { name: 'Voir le document type' }))
    fireEvent.click(within(await screen.findByRole('dialog', { name: 'Convocation · Document type' })).getByRole('button', { name: 'Rétablir le document type' }))
    fireEvent.click(within(await screen.findByRole('dialog', { name: 'Rétablir le document type ?' })).getByRole('button', { name: 'Annuler' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(editeur().textContent).toContain('CONVOCATION EXCEL')
    expect(ecritures(fetchMock)).toHaveLength(0)
  })

  it('« Enregistrer » : PUT du modèle de la formation, message, on reste dans l’éditeur', async () => {
    const { fetchMock, router } = await ouvrirEditeur()
    act(() => { editeur().editor.commands.insertContent(' MODIFIÉ') })
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }))
    expect(await screen.findByText('Document enregistré pour la formation « Excel intermédiaire ».')).toBeTruthy()
    const [[adresse, options]] = ecritures(fetchMock)
    expect(adresse).toMatch(/\/formations\/7\/modeles\/CONVOCATION\/$/)
    expect(options.method).toBe('PUT')
    expect(JSON.parse(options.body).contenu).toContain('MODIFIÉ')
    expect(router.state.location.pathname).toBe('/bibliotheque/formations/7/convocation')
  })

  it('échec de l’enregistrement : message', async () => {
    await ouvrirEditeur({ enregistrer: () => ok({ code: 'CONTENU_INVALIDE', detail: 'Le document envoyé est vide ou illisible.' }, 400) })
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }))
    expect((await screen.findByRole('alert')).textContent).toBe('Le document envoyé est vide ou illisible.')
  })

  it('« ← Retour » › « Quitter sans enregistrer » : retour au dossier de la formation, rien n’est envoyé', async () => {
    const { fetchMock, router } = await ouvrirEditeur()
    act(() => { editeur().editor.commands.insertContent(' AJOUT') })
    fireEvent.click(screen.getByRole('button', { name: '← Retour' }))
    const quitter = await screen.findByRole('dialog', { name: 'Quitter sans enregistrer ?' }) // SCRUM-244 RG8
    expect(quitter.textContent).toContain('Vos modifications du document seront perdues.')
    fireEvent.click(within(quitter).getByRole('button', { name: 'Quitter sans enregistrer' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/bibliotheque/formations/7'))
    expect(ecritures(fetchMock)).toHaveLength(0)
  })

  it('« Télécharger en Word » : le modèle de la formation enregistré', async () => {
    const fetchMock = simulerBackend()
    fetchMock.mockImplementation(async (url) => {
      if (/\/formations\/\d+\/formulaires\/$/.test(url)) return ok({ formulaires: [] }) // SCRUM-240 : aucune copie
      if (url.endsWith('/auth/moi')) return ok({ id: 1, email: 'camille@organisme.fr' })
      if (url.endsWith('/variables/')) return ok(CATALOGUE)
      if (url.endsWith('/export.docx')) return { ok: true, status: 200, blob: async () => new Blob(['PK']) }
      return ok(CONVOCATION)
    })
    afficher('/bibliotheque/formations/7/convocation')
    await screen.findByRole('textbox', { name: 'Convocation' })
    fireEvent.click(screen.getByRole('button', { name: 'Télécharger en Word' }))
    await waitFor(() => expect(telecharges).toEqual(['Modèle - Convocation.docx']))
    expect(fetchMock.mock.calls.some(([u]) => /\/formations\/7\/modeles\/CONVOCATION\/export\.docx$/.test(u))).toBe(true)
  })

  it('modèle de la formation venu d’un Word : encadré « Document importé »', async () => {
    await ouvrirEditeur({ modele: { ...CONVOCATION, nom_fichier_importe: 'Convocation Excel.docx' } })
    expect(screen.getByText('Document importé')).toBeTruthy()
    expect(screen.getByText('Convocation Excel.docx')).toBeTruthy()
  })
})
