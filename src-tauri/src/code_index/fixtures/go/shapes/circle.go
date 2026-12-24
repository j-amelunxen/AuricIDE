package shapes

const Pi = 3

type Circle struct {
	Radius int
}

func (c Circle) Area() int {
	return Pi * square(c.Radius)
}
