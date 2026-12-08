"use client"

import {
  type ReactNode,
  useEffect,
  useRef,
  useState,
  useTransition,
} from "react"
import { unstable_rethrow } from "next/navigation"
import { toast } from "sonner"
import {
  getServiceImageUploadSignature,
  saveService,
} from "@/app/admin/servicos/actions"
import { resizeImageForUpload } from "@/app/_lib/resize-image"
import { SERVICE_IMAGE_ACCEPT } from "@/app/_lib/service-image-file"
import {
  prepareServiceImage,
  uploadServiceImageToCloudinary,
} from "@/app/_lib/service-image-upload"
import { Button } from "./button"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "./dialog"
import { Input } from "./input"
import { Label } from "./label"
import ServiceImage from "./service-image"

export interface AdminServiceFormValues {
  id: string
  name: string
  description: string
  /** Já formatado para o campo, com vírgula: "45,00". */
  price: string
  durationMinutes: number
  includedInOthers: boolean
  imageUrl: string | null
}

interface AdminServiceFormProps {
  /** Sem serviço, o formulário cria um novo. */
  service?: AdminServiceFormValues
  uploadsEnabled: boolean
  trigger: ReactNode
}

const textareaClassName =
  "border-input placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-ring/50 min-h-20 w-full rounded-md border bg-transparent px-3 py-2 text-base shadow-xs outline-none focus-visible:ring-[3px] md:text-sm"

const AdminServiceForm = ({
  service,
  uploadsEnabled,
  trigger,
}: AdminServiceFormProps) => {
  const [open, setOpen] = useState(false)
  const [isPending, startTransition] = useTransition()
  const [isPreparingImage, setIsPreparingImage] = useState(false)
  const [isUploadingImage, setIsUploadingImage] = useState(false)
  // Erro da foto, também na tela além do toast: no celular o toast some
  // rápido e fica atrás do teclado.
  const [imageError, setImageError] = useState<string | null>(null)

  const [name, setName] = useState("")
  const [description, setDescription] = useState("")
  const [price, setPrice] = useState("")
  const [duration, setDuration] = useState("")
  const [includedInOthers, setIncludedInOthers] = useState(false)
  // Foto nova pronta para enviar (reduzida, ou o HEIC original quando o
  // navegador não lê HEIC), e a URL local para a prévia. O envio para a
  // Cloudinary só acontece ao salvar: desistir não deixa arquivo solto.
  const [newImage, setNewImage] = useState<File | null>(null)
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const [removeImage, setRemoveImage] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const isEditing = Boolean(service)

  // Cada abertura começa do estado salvo, não do que ficou de uma edição
  // abandonada.
  const resetForm = () => {
    setName(service?.name ?? "")
    setDescription(service?.description ?? "")
    setPrice(service?.price ?? "")
    setDuration(service ? String(service.durationMinutes) : "")
    setIncludedInOthers(service?.includedInOthers ?? false)
    setNewImage(null)
    setPreviewUrl(null)
    setRemoveImage(false)
    setImageError(null)
  }

  useEffect(() => {
    if (!previewUrl) return
    return () => URL.revokeObjectURL(previewUrl)
  }, [previewUrl])

  const busy = isPending || isPreparingImage

  const handleOpenChange = (nextOpen: boolean) => {
    // Fechar no meio do envio perderia a foto já enviada sem gravar.
    if (!nextOpen && busy) return
    if (nextOpen) resetForm()
    setOpen(nextOpen)
  }

  const showImageError = (message: string) => {
    setImageError(message)
    toast.error(message)
  }

  const handleFileChange = async (
    event: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const file = event.target.files?.[0]
    // Limpa o input para que escolher o mesmo arquivo de novo dispare onChange.
    event.target.value = ""
    if (!file) return

    setImageError(null)
    setIsPreparingImage(true)
    try {
      const prepared = await prepareServiceImage(file, resizeImageForUpload)
      if (!prepared.ok) {
        showImageError(prepared.message)
        return
      }
      setNewImage(prepared.file)
      // HEIC que o navegador não lê também não aparece em <img>: sem prévia,
      // com o nome do arquivo no lugar.
      setPreviewUrl(
        prepared.resized ? URL.createObjectURL(prepared.file) : null,
      )
      setRemoveImage(false)
    } finally {
      setIsPreparingImage(false)
    }
  }

  const handleRemoveImage = () => {
    setNewImage(null)
    setPreviewUrl(null)
    setRemoveImage(true)
    setImageError(null)
  }

  const currentImage =
    previewUrl ?? (newImage || removeImage ? null : (service?.imageUrl ?? null))
  const hasImage = Boolean(currentImage || newImage)

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setImageError(null)

    startTransition(async () => {
      try {
        // A foto vai do navegador direto para a Cloudinary; a action recebe
        // só a URL. Assim a foto não passa pela função da Vercel.
        let imageUrl: string | undefined
        if (newImage) {
          setIsUploadingImage(true)
          try {
            const signed = await getServiceImageUploadSignature()
            if (!signed.success) {
              showImageError(signed.message)
              return
            }
            const uploaded = await uploadServiceImageToCloudinary(
              newImage,
              signed.upload,
            )
            if (!uploaded.ok) {
              showImageError(uploaded.message)
              return
            }
            imageUrl = uploaded.url
          } finally {
            setIsUploadingImage(false)
          }
        }

        const formData = new FormData()
        if (service) formData.set("id", service.id)
        formData.set("name", name)
        formData.set("description", description)
        formData.set("price", price)
        formData.set("durationMinutes", duration)
        formData.set("includedInOthers", String(includedInOthers))
        formData.set("removeImage", String(removeImage))
        if (imageUrl) formData.set("imageUrl", imageUrl)

        const result = await saveService(formData)
        if (!result.success) {
          toast.error(result.message)
          return
        }
        toast.success(isEditing ? "Serviço atualizado!" : "Serviço criado!")
        setOpen(false)
      } catch (error) {
        // Redirecionamento (sessão expirada) segue para o Next; o resto
        // (rede caiu, erro no servidor) vira mensagem, não tela de erro.
        unstable_rethrow(error)
        toast.error(
          "Não foi possível salvar agora. Confira a internet e tente de novo.",
        )
      }
    })
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className="max-h-[90dvh] w-[90%] overflow-y-auto overscroll-contain rounded-lg">
        <DialogHeader>
          <DialogTitle>
            {isEditing ? "Editar serviço" : "Novo serviço"}
          </DialogTitle>
          <DialogDescription>
            {isEditing
              ? "As mudanças valem para os próximos agendamentos. Os já marcados mantêm a duração de quando foram feitos."
              : "O serviço entra no fim da lista, já visível para os clientes."}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="flex items-center gap-4">
            <div className="relative h-20 w-20 shrink-0">
              <ServiceImage
                src={currentImage}
                alt={name || "Foto do serviço"}
                sizes="80px"
                className="rounded-lg"
              />
            </div>
            <div className="flex flex-col items-start gap-2">
              <input
                ref={fileInputRef}
                type="file"
                accept={SERVICE_IMAGE_ACCEPT}
                className="hidden"
                onChange={handleFileChange}
                disabled={!uploadsEnabled || busy}
              />
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={!uploadsEnabled || busy}
                onClick={() => fileInputRef.current?.click()}
              >
                {isPreparingImage
                  ? "Preparando foto…"
                  : hasImage
                    ? "Trocar foto"
                    : "Escolher foto"}
              </Button>
              {newImage && !previewUrl && (
                <p className="text-muted-foreground max-w-48 text-xs break-all">
                  {newImage.name}: a prévia aparece depois de salvar.
                </p>
              )}
              {hasImage && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="text-destructive hover:text-destructive"
                  disabled={busy}
                  onClick={handleRemoveImage}
                >
                  Remover foto
                </Button>
              )}
              {!uploadsEnabled && (
                <p className="text-muted-foreground text-xs">
                  Envio de fotos indisponível no momento.
                </p>
              )}
              {imageError && (
                <p role="alert" className="text-destructive text-xs">
                  {imageError}
                </p>
              )}
            </div>
          </div>

          <div className="space-y-1">
            <Label htmlFor="service-name">Nome</Label>
            <Input
              id="service-name"
              value={name}
              maxLength={60}
              required
              placeholder="Ex.: Corte de Cabelo"
              onChange={(event) => setName(event.target.value)}
            />
          </div>

          <div className="space-y-1">
            <Label htmlFor="service-description">Descrição (opcional)</Label>
            <textarea
              id="service-description"
              value={description}
              maxLength={200}
              className={textareaClassName}
              onChange={(event) => setDescription(event.target.value)}
            />
          </div>

          <div className="space-y-1">
            <Label htmlFor="service-price">Preço (R$)</Label>
            <Input
              id="service-price"
              inputMode="decimal"
              value={price}
              required
              placeholder="45,00"
              onChange={(event) => setPrice(event.target.value)}
            />
          </div>

          <div className="space-y-1">
            <Label htmlFor="service-duration" className="leading-snug">
              Duração (min) — quando é o único serviço ou quando soma tempo
            </Label>
            <Input
              id="service-duration"
              type="number"
              inputMode="numeric"
              min={5}
              max={240}
              step={5}
              value={duration}
              required
              placeholder="30"
              onChange={(event) => setDuration(event.target.value)}
            />
            <p className="text-muted-foreground text-xs">
              A partir de 5 minutos, de 5 em 5.
            </p>
          </div>

          <label
            htmlFor="service-included-in-others"
            className="flex cursor-pointer items-start gap-3 rounded-md border p-3"
          >
            <input
              id="service-included-in-others"
              type="checkbox"
              checked={includedInOthers}
              onChange={(event) => setIncludedInOthers(event.target.checked)}
              className="mt-0.5 size-4 shrink-0 accent-[var(--brand-gold)]"
            />
            <span className="space-y-1">
              <span className="block text-sm font-medium">
                Não soma tempo quando combinado com outros serviços
              </span>
              <span className="text-muted-foreground block text-xs">
                Com outro serviço que soma tempo, este só acrescenta o preço.
                Sozinho, ocupa a duração acima.
              </span>
            </span>
          </label>

          <DialogFooter className="grid grid-cols-2 gap-3">
            <DialogClose asChild>
              <Button type="button" variant="secondary" disabled={busy}>
                Voltar
              </Button>
            </DialogClose>
            <Button type="submit" disabled={busy}>
              {isUploadingImage
                ? "Enviando foto…"
                : isPending
                  ? "Salvando…"
                  : "Salvar"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export default AdminServiceForm
