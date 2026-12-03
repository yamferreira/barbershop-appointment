import { Button } from "./button"
import { MenuIcon } from "lucide-react"
import { Sheet, SheetTrigger } from "./sheet"
import SideBarSheet from "./sidebar-sheet"
import Link from "next/link"
import NobreLogo from "./nobre-logo"

const Header = () => {
  return (
    <header className="relative border-b border-[var(--brand-gold-line)] bg-[var(--brand-moss)] px-4 pt-4 pb-[30px]">
      <Link
        href="/"
        aria-label="Nobre Barbearia, início"
        className="mx-auto flex w-fit"
      >
        <NobreLogo priority />
      </Link>

      {/* Absoluto: o botão não ocupa espaço na linha e a logo fica no centro
          exato da tela. */}
      <Sheet>
        <SheetTrigger asChild>
          <Button
            size="icon"
            variant="ghost"
            aria-label="Abrir menu"
            className="absolute top-4 right-4 text-[var(--brand-gold)] hover:bg-white/10 hover:text-[var(--brand-gold)]"
          >
            <MenuIcon className="size-6" />
          </Button>
        </SheetTrigger>
        <SideBarSheet />
      </Sheet>
    </header>
  )
}

export default Header
