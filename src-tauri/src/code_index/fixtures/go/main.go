package main

import (
	"fmt"

	"example.com/kit/shapes"
	geo "example.com/kit/shapes"
	"example.com/other/lib"
)

func main() {
	unit := shapes.Unit()
	var round geo.Circle = unit
	fmt.Println(round.Area(), shapes.Pi, lib.Thing)
}
