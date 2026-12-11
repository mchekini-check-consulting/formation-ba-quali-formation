import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { initiales, seDeconnecter } from '../compte/serviceCompte'
import { lienBientot, PAGES_PROFIL } from '../pages/fonctionnalites'
import Icone from './Icone'
import { maintenantParis } from '../sessions/regleEnvoi'
import { lireNotifications, marquerLue, quandArrivee, RAFRAICHISSEMENT_MS } from './serviceNotifications'

// SCRUM-203 : une notification de la cloche ; non lue : en gras avec un point orange. Un clic la marque lue et ouvre
// l'onglet Documents de sa session ; SCRUM-273 : une alerte d'émargement ouvre sa feuille (`lien`).
function LigneNotification({ notification: n, maintenant, onOuvrir }) {
  return (
    <li>
      <button type="button" className={`bh-notif${n.lue ? '' : ' non-lue'}`} onClick={() => onOuvrir(n)}>
        {!n.lue && <span className="bh-point" aria-label="Non lue" />}
        <span className="bh-notif-texte">{n.texte}<small>{quandArrivee(n.date, maintenant)}</small></span>
      </button>
    </li>
  )
}

// Haut de page (SCRUM-19) : cloche de notifications et profil du compte connecté.
// Le profil n'affiche que les initiales : l'e-mail n'apparaît qu'en ouvrant la liste.
// Un clic sur l'un ouvre sa liste (et ferme l'autre) ; un clic à côté ou Échap la referme.
// « Se déconnecter » (SCRUM-17) ferme la connexion puis ramène à la page de connexion.
function BarreHaut({ compte }) {
  const navigate = useNavigate()
  const [ouvert, setOuvert] = useState(null) // 'notifications', 'profil' ou null
  const [erreur, setErreur] = useState(null)
  const zone = useRef(null)
  const [cloche, setCloche] = useState({ nonLues: 0, notifications: [] })

  // SCRUM-203 : notifications du compte connecté, relues chaque minute (décision BA) ; en cas d'échec, on garde les
  // dernières reçues
  const relire = useCallback(() => lireNotifications().then(setCloche).catch(() => {}), [])
  useEffect(() => {
    if (!compte) return undefined
    void relire()
    const minuteur = setInterval(() => { void relire() }, RAFRAICHISSEMENT_MS)
    return () => clearInterval(minuteur)
  }, [compte, relire])

  const ouvrirNotification = async (n) => {
    setOuvert(null)
    if (!n.lue) {
      setCloche((c) => ({ nonLues: Math.max(0, c.nonLues - 1), notifications: c.notifications.map((x) => (x.id === n.id ? { ...x, lue: true } : x)) }))
      await marquerLue(n.id).catch(() => {})
    }
    if (n.lien) void navigate(n.lien)
    else void navigate(`/sessions/${n.session}`, { state: { onglet: 'documents' } })
  }

  useEffect(() => {
    if (!ouvert) return undefined
    const clic = (e) => { if (!zone.current.contains(e.target)) setOuvert(null) }
    const touche = (e) => { if (e.key === 'Escape') setOuvert(null) }
    document.addEventListener('mousedown', clic)
    document.addEventListener('keydown', touche)
    return () => { document.removeEventListener('mousedown', clic); document.removeEventListener('keydown', touche) }
  }, [ouvert])

  const basculer = (liste) => { setErreur(null); setOuvert(ouvert === liste ? null : liste) }

  const deconnecter = async () => {
    try {
      await seDeconnecter()
      // replace : le bouton « retour » du navigateur ne ramène pas sur la page quittée
      void navigate('/se-connecter', { replace: true, state: { deconnecte: true } })
    } catch (e) {
      setErreur(e.message)
    }
  }

  return (
    <div className="topbar-droite" ref={zone}>
      <div className="bh-zone">
        {/* Maquette E3 : le nom du bouton annonce aussi le nombre de notifications non lues */}
        <button type="button" className="icone-btn" aria-label={cloche.nonLues > 0 ? `Notifications, ${cloche.nonLues} non lue${cloche.nonLues > 1 ? 's' : ''}` : 'Notifications'} aria-haspopup="true"
          aria-expanded={ouvert === 'notifications'} onClick={() => basculer('notifications')}>
          <Icone nom="notifications" taille={18} />
          {cloche.nonLues > 0 && <span className="bh-pastille" data-testid="pastille-notifications" aria-hidden="true">{cloche.nonLues > 99 ? '99+' : cloche.nonLues}</span>}
        </button>
        {ouvert === 'notifications' && (
          <section className="bh-panneau bh-notifications" aria-label="Notifications">
            <h2>Notifications</h2>
            {cloche.notifications.length === 0 ? <p className="bh-vide">Aucune notification</p> : (
              <ul className="bh-liste">
                {cloche.notifications.map((n) => <LigneNotification key={n.id} notification={n} maintenant={maintenantParis()} onOuvrir={ouvrirNotification} />)}
              </ul>
            )}
          </section>
        )}
      </div>

      {compte && (
        <div className="bh-zone">
          <button type="button" className="bh-profil" aria-label="Profil" aria-haspopup="menu"
            aria-expanded={ouvert === 'profil'} onClick={() => basculer('profil')}>
            <span className="avatar" aria-hidden="true">{initiales(compte.email)}</span>
            <span className={`bh-chev${ouvert === 'profil' ? ' ouvert' : ''}`} aria-hidden="true"><Icone nom="chev" taille={16} /></span>
          </button>
          {ouvert === 'profil' && (
            <div className="bh-panneau bh-menu" role="menu" aria-label="Profil">
              <p className="bh-compte">{compte.email}</p>
              {PAGES_PROFIL.map((p) => (
                <Link key={p.code} role="menuitem" to={p.lien || lienBientot(p.code)} onClick={() => setOuvert(null)}>{p.titre}</Link>
              ))}
              <button type="button" role="menuitem" className="bh-deconnexion" onClick={deconnecter}>Se déconnecter</button>
              {erreur && <p className="bh-erreur" role="alert">{erreur}</p>}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

export default BarreHaut
