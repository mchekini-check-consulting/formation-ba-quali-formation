import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { routes } from '../App'
import { messageSuppressionImpossible } from '../apprenants/apprenants'
import { MSG_NDA_OBLIGATOIRE } from '../formateurs/formateurs'

// SCRUM-295 : « Modifier » sur chaque ligne des apprenants, formateurs et entreprises clientes (même formulaire que la
// création, prérempli) ; apprenant rattaché à une entreprise ; NDA obligatoire pour un sous-traitant ; plus de
// « Présences » ; suppression d'un apprenant sans session.
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const reponse = (status, corps) => ({ ok: status < 400, status, json: async () => corps })

const CLAIRE = { id: 1, prenom: 'Claire', nom: 'Martin', email: 'claire@exemple.fr', telephone: '', statut: 'SALARIE',
  entreprise: '', entreprise_id: null, poste: '', nombre_sessions: 0 }
const HUGO = { id: 2, prenom: 'Hugo', nom: 'Bernard', email: 'hugo@exemple.fr', telephone: '', statut: 'PARTICULIER',
  entreprise: '', entreprise_id: null, poste: '', nombre_sessions: 2 }
const MARC = { id: 5, prenom: 'Marc', nom: 'Garnier', email: 'marc@exemple.fr', telephone: '', specialites: 'Bureautique',
  entreprise: '', statut: 'SALARIE', numero_nda: '', nombre_sessions: 1 }
const DURAND = { id: 9, raison_sociale: 'DURAND', siret: '38945612300034', ville: 'Paris', opco: '', interlocuteur: '',
  nombre_salaries: 3 }
const FICHE_DURAND = { ...DURAND, forme_juridique: 'SAS', code_naf: '', adresse: '12 rue de la Paix', code_postal: '75002',
  adresse_facturation_identique: true, adresse_facturation: '', email: 'contact@durand.fr', interlocuteur_prenom: '',
  interlocuteur_nom: '', interlocuteur_role: '', interlocuteur_email: '', interlocuteur_telephone: '' }

// Faux backend : `routes` associe « MÉTHODE /chemin » à une réponse (fonction du corps envoyé)
function backend(routesSpeciales = {}) {
  const fetch = vi.fn(async (url, options = {}) => {
    const chemin = url.replace(/^\/api/, '').split('?')[0]
    const cle = `${options.method || 'GET'} ${chemin}`
    const corps = options.body && typeof options.body === 'string' ? JSON.parse(options.body) : undefined
    const routesBackend = {
      'GET /apprenants/': () => reponse(200, [CLAIRE, HUGO]),
      'GET /formateurs/': () => reponse(200, [MARC]),
      'GET /entreprises/': () => reponse(200, [DURAND]),
      'GET /formateurs/5/': () => reponse(200, { ...MARC, documents: [{ id: 1, type: 'CV', nom_fichier: 'CV_Marc.pdf', taille: 2048 }] }),
      'GET /entreprises/fiche/9/': () => reponse(200, FICHE_DURAND),
      'POST /emails/verification': () => reponse(200, { erreur: null, suggestion: null }),
      ...routesSpeciales,
    }
    return (routesBackend[cle] || (() => reponse(404, {})))(corps)
  })
  vi.stubGlobal('fetch', fetch)
  return fetch
}
const envoyes = (fetch, cle) => fetch.mock.calls
  .filter(([url, o]) => `${o?.method || 'GET'} ${url.replace(/^\/api/, '')}` === cle).map(([, o]) => (o.body ? JSON.parse(o.body) : null))

function afficher() {
  render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/parties-prenantes'] })} />)
}
const ligne = async (liste, nom) => within(await screen.findByRole('list', { name: liste })).getByText(nom).closest('li')
const saisir = (label, valeur) => fireEvent.change(screen.getByLabelText(new RegExp(`^${label}`)), { target: { value: valeur } })
const bouton = (nom) => screen.getByRole('button', { name: nom })

describe('Apprenants : modifier (SCRUM-295)', () => {
  it('CA1 / CA2 : formulaire prérempli ; téléphone et entreprise enregistrés, la ligne est mise à jour', async () => {
    const fetch = backend({
      'PUT /apprenants/1/': (corps) => reponse(200, { ...CLAIRE, ...corps, entreprise: 'DURAND', nombre_sessions: 7 }),
    })
    afficher()
    fireEvent.click(within(await ligne('Apprenants', 'Claire Martin')).getByRole('button', { name: 'Modifier Claire Martin' }))
    const fenetre = await screen.findByRole('dialog', { name: 'Modifier l’apprenant' })
    expect(within(fenetre).getByLabelText(/^Prénom/).value).toBe('Claire')
    expect(within(fenetre).getByLabelText(/^E-mail/).value).toBe('claire@exemple.fr')
    await waitFor(() => expect(within(fenetre).getByRole('option', { name: 'DURAND' })).toBeTruthy())
    expect(within(fenetre).getByRole('option', { name: 'Aucune entreprise' })).toBeTruthy()
    saisir('Téléphone', '06 12 34 56 78')
    saisir('Entreprise', '9')
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Enregistrer' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Modifier l’apprenant' })).toBeNull())
    expect(envoyes(fetch, 'PUT /apprenants/1/')).toEqual([{ prenom: 'Claire', nom: 'Martin', email: 'claire@exemple.fr',
      telephone: '06 12 34 56 78', statut: 'SALARIE', entreprise_id: 9, poste: '' }])
    const maj = await ligne('Apprenants', 'Claire Martin')
    expect(maj.textContent).toContain('DURAND')
    expect(maj.textContent).toContain('0 session') // nombre de sessions de la liste gardé
  })

  it('CA3 : e-mail refusé par le serveur (domaine inexistant) : message sous le champ, rien ne change', async () => {
    backend({ 'PUT /apprenants/1/': () => reponse(400, { email: ['Le domaine « gmial.co » n’existe pas. Vérifiez l’adresse.'] }) })
    afficher()
    fireEvent.click(within(await ligne('Apprenants', 'Claire Martin')).getByRole('button', { name: 'Modifier Claire Martin' }))
    await screen.findByRole('dialog', { name: 'Modifier l’apprenant' })
    saisir('E-mail', 'claire@gmial.co')
    fireEvent.click(bouton('Enregistrer'))
    await waitFor(() => expect(document.getElementById('app-email-err').textContent)
      .toBe('Le domaine « gmial.co » n’existe pas. Vérifiez l’adresse.'))
    expect(screen.getByRole('dialog', { name: 'Modifier l’apprenant' })).toBeTruthy()
  })

  it('CA5 : plus de « Présences » dans la liste', async () => {
    backend()
    afficher()
    await ligne('Apprenants', 'Hugo Bernard')
    expect(screen.queryByRole('button', { name: /^Présences/ })).toBeNull()
  })
})

describe('Apprenants : supprimer (SCRUM-295 CA6)', () => {
  it('0 session : confirmation « Supprimer Claire Martin ? Cette action est définitive. », puis la ligne disparaît', async () => {
    const fetch = backend({ 'DELETE /apprenants/1/': () => reponse(204, null) })
    afficher()
    fireEvent.click(within(await ligne('Apprenants', 'Claire Martin')).getByRole('button', { name: 'Supprimer Claire Martin' }))
    const dialogue = screen.getByRole('dialog', { name: 'Supprimer Claire Martin ?' })
    expect(within(dialogue).getByText('Cette action est définitive.')).toBeTruthy()
    fireEvent.click(within(dialogue).getByRole('button', { name: 'Annuler' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(envoyes(fetch, 'DELETE /apprenants/1/')).toEqual([])

    fireEvent.click(within(await ligne('Apprenants', 'Claire Martin')).getByRole('button', { name: 'Supprimer Claire Martin' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Supprimer' }))
    await waitFor(() => expect(screen.queryByText('Claire Martin')).toBeNull())
    expect(envoyes(fetch, 'DELETE /apprenants/1/')).toHaveLength(1)
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Apprenants · 1')
  })

  it('1 session ou plus : suppression impossible, avec le message, sans appel au serveur', async () => {
    const fetch = backend()
    afficher()
    fireEvent.click(within(await ligne('Apprenants', 'Hugo Bernard')).getByRole('button', { name: 'Supprimer Hugo Bernard' }))
    const dialogue = screen.getByRole('dialog', { name: 'Suppression impossible' })
    expect(within(dialogue).getByText('Rattaché à 2 session(s) : suppression impossible.')).toBeTruthy()
    fireEvent.click(within(dialogue).getAllByRole('button', { name: 'Fermer' }).at(-1)) // la croix s'appelle aussi « Fermer »
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(fetch.mock.calls.some(([, o]) => o?.method === 'DELETE')).toBe(false)
  })

  it('refus du serveur (rattaché entre-temps) ou autre erreur : le message est affiché', async () => {
    let refus = reponse(409, { code: 'APPRENANT_RATTACHE', detail: messageSuppressionImpossible(1) })
    backend({ 'DELETE /apprenants/1/': () => refus })
    afficher()
    fireEvent.click(within(await ligne('Apprenants', 'Claire Martin')).getByRole('button', { name: 'Supprimer Claire Martin' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Supprimer' }))
    expect(await screen.findByText('Rattaché à 1 session(s) : suppression impossible.')).toBeTruthy()
    fireEvent.click(screen.getAllByRole('button', { name: 'Fermer' }).at(-1))

    refus = reponse(500, null)
    fireEvent.click(within(await ligne('Apprenants', 'Claire Martin')).getByRole('button', { name: 'Supprimer Claire Martin' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Supprimer' }))
    expect((await screen.findByRole('alert')).textContent).toBe('Une erreur est survenue. Rechargez la page.')
  })
})

describe('Formateurs : modifier (SCRUM-295)', () => {
  const ouvrir = async () => {
    fireEvent.click(screen.getByRole('tab', { name: /^Formateurs/ }))
    fireEvent.click(within(await ligne('Formateurs', 'Marc Garnier')).getByRole('button', { name: 'Modifier Marc Garnier' }))
    return screen.findByRole('dialog', { name: 'Modifier le formateur' })
  }

  it('CA1 : prérempli, documents déjà enregistrés affichés ; téléphone enregistré', async () => {
    const fetch = backend({ 'PUT /formateurs/5/': (corps) => reponse(200, { ...MARC, ...corps, telephone: '0612345678' }) })
    afficher()
    const fenetre = await ouvrir()
    expect(within(fenetre).getByLabelText(/^Titre ou qualité/).value).toBe('Bureautique')
    expect(await within(fenetre).findByText('CV_Marc.pdf')).toBeTruthy()
    expect(within(fenetre).queryByLabelText('Importer un CV')).toBeNull() // 1 CV maximum, déjà enregistré
    saisir('Téléphone', '06 12 34 56 78')
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Enregistrer' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Modifier le formateur' })).toBeNull())
    expect(envoyes(fetch, 'PUT /formateurs/5/')[0]).toMatchObject({ telephone: '06 12 34 56 78', statut: 'SALARIE', numero_nda: '' })
    expect((await ligne('Formateurs', 'Marc Garnier')).textContent).toContain('1 session')
  })

  it('CA4 : sous-traitant sans NDA : enregistrement bloqué avec le message ; salarié : NDA non demandé', async () => {
    const fetch = backend()
    afficher()
    await ouvrir()
    expect(screen.queryByLabelText(/^N° de déclaration/)).toBeNull()
    fireEvent.click(screen.getByRole('radio', { name: 'Sous-traitant' }))
    fireEvent.click(bouton('Enregistrer'))
    expect(document.getElementById('frm-numero_nda-err').textContent).toBe(MSG_NDA_OBLIGATOIRE)
    expect(envoyes(fetch, 'PUT /formateurs/5/')).toEqual([])
  })

  it('un document ajouté qui ne peut pas être enregistré est signalé', async () => {
    backend({
      'PUT /formateurs/5/': (corps) => reponse(200, { ...MARC, ...corps }),
      'POST /formateurs/5/documents/': () => reponse(400, { code: 'TROP_DE_DIPLOMES', detail: 'refusé' }),
    })
    afficher()
    await ouvrir()
    const fichier = new File(['x'], 'Master.pdf', { type: 'application/pdf' })
    fireEvent.change(screen.getByLabelText('Importer un diplôme'), { target: { files: [fichier] } })
    fireEvent.click(bouton('Enregistrer'))
    expect((await screen.findByRole('alert')).textContent)
      .toBe('Le formateur « Marc Garnier » a été modifié, mais le fichier « Master.pdf » n’a pas été enregistré.')
  })
})

describe('Entreprises clientes : modifier (SCRUM-295)', () => {
  const ouvrir = async () => {
    fireEvent.click(screen.getByRole('tab', { name: /^Entreprises clientes/ }))
    fireEvent.click(within(await ligne('Entreprises clientes', 'DURAND')).getByRole('button', { name: 'Modifier DURAND' }))
    return screen.findByRole('dialog', { name: 'Modifier l’entreprise cliente' })
  }

  it('CA1 : fiche complète préremplie, sans recherche dans l’annuaire ; enregistrée, la ligne est mise à jour', async () => {
    const fetch = backend({
      'PUT /entreprises/fiche/9/': (corps) => reponse(200, { ...FICHE_DURAND, ...corps, raison_sociale: 'DURAND SAS', nombre_salaries: 0 }),
    })
    afficher()
    const fenetre = await ouvrir()
    expect(await within(fenetre).findByDisplayValue('12 rue de la Paix')).toBeTruthy()
    expect(within(fenetre).queryByLabelText('Raison sociale ou SIRET')).toBeNull()
    expect(within(fenetre).getByLabelText(/^SIRET/).value).toBe('38945612300034')
    saisir('Téléphone', '06 12 34 56 78')
    saisir('Raison sociale', 'DURAND SAS')
    fireEvent.click(within(fenetre).getByRole('button', { name: 'Enregistrer' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(envoyes(fetch, 'PUT /entreprises/fiche/9/')[0]).toMatchObject({
      raison_sociale: 'DURAND SAS', siret: '38945612300034', interlocuteur_telephone: '06 12 34 56 78', email: 'contact@durand.fr' })
    const maj = await ligne('Entreprises clientes', 'DURAND SAS')
    expect(maj.textContent).toContain('3 salariés')
  })

  it('SIRET déjà enregistré : message sous le champ', async () => {
    backend({ 'PUT /entreprises/fiche/9/': () => reponse(409, { code: 'SIRET_DEJA_ENREGISTRE', detail: 'Cette entreprise est déjà enregistrée.' }) })
    afficher()
    await ouvrir()
    await screen.findByDisplayValue('12 rue de la Paix')
    fireEvent.click(bouton('Enregistrer'))
    await waitFor(() => expect(document.getElementById('ent-siret-err').textContent).toBe('Cette entreprise est déjà enregistrée.'))
  })

  it('fiche impossible à charger : message, rien à enregistrer', async () => {
    backend({ 'GET /entreprises/fiche/9/': () => reponse(404, { code: 'ENTREPRISE_INTROUVABLE', detail: 'Entreprise introuvable' }) })
    afficher()
    const fenetre = await ouvrir()
    expect((await within(fenetre).findByRole('alert')).textContent).toBe('Entreprise introuvable')
    expect(within(fenetre).getByRole('button', { name: 'Enregistrer' }).disabled).toBe(true)
  })
})
