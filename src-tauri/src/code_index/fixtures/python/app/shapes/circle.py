PI = 3


def area(radius):
    return PI * radius * radius


class Circle:
    sides = 0

    def __init__(self, radius):
        self.radius = radius
        self.total = 0

    def area(self):
        return area(self.radius)
