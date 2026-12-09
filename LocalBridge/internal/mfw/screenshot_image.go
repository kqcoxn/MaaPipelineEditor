package mfw

import (
	"image"
	"image/draw"
	"math"

	xdraw "golang.org/x/image/draw"
)

func resolveScreenshotTargetSize(w, h int, res *ScreenshotResolution, outputLongSide int32) (int, int) {
	tw, th := w, h
	if res != nil && !res.UseRawSize && w > 0 && h > 0 {
		var scale float64
		switch {
		case res.TargetExpand[0] > 0 && res.TargetExpand[1] > 0:
			scale = max(float64(res.TargetExpand[0])/float64(w), float64(res.TargetExpand[1])/float64(h))
		case res.TargetLongSide > 0:
			scale = float64(res.TargetLongSide) / float64(max(w, h))
		case res.TargetShortSide > 0:
			scale = float64(res.TargetShortSide) / float64(min(w, h))
		}
		if scale > 0 {
			tw, th = max(1, int(math.Round(float64(w)*scale))), max(1, int(math.Round(float64(h)*scale)))
		}
	}
	if outputLongSide > 0 && max(tw, th) > int(outputLongSide) {
		scale := float64(outputLongSide) / float64(max(tw, th))
		tw, th = max(1, int(math.Round(float64(tw)*scale))), max(1, int(math.Round(float64(th)*scale)))
	}
	return tw, th
}

func resizeImageToSize(source image.Image, tw, th int) image.Image {
	if source == nil || tw <= 0 || th <= 0 || (source.Bounds().Dx() == tw && source.Bounds().Dy() == th) {
		return source
	}
	dst := image.NewRGBA(image.Rect(0, 0, tw, th))
	xdraw.CatmullRom.Scale(dst, dst.Bounds(), source, source.Bounds(), draw.Src, nil)
	return dst
}

func resizeImageToLongSide(source image.Image, targetLongSide int32) image.Image {
	if source == nil || targetLongSide <= 0 {
		return source
	}
	tw, th := resolveScreenshotTargetSize(source.Bounds().Dx(), source.Bounds().Dy(), nil, targetLongSide)
	return resizeImageToSize(source, tw, th)
}
