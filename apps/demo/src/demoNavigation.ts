const links = document.querySelectorAll<HTMLAnchorElement>('a[data-demo]')

export function updateDemoNavigation(mode: string): void {
  const currentUrl = new URL(location.href)
  const currentCamera = new URLSearchParams(currentUrl.hash.slice(1)).get('camera')

  for (const link of links) {
    const destination = new URL(currentUrl)
    const demo = link.dataset.demo!
    destination.searchParams.set('mode', demo)
    if (currentCamera) {
      destination.searchParams.set('camera', currentCamera)
      destination.hash = ''
    }
    link.href = destination.href

    if (demo === mode) {
      link.setAttribute('aria-current', 'page')
    } else {
      link.removeAttribute('aria-current')
    }
  }
}
