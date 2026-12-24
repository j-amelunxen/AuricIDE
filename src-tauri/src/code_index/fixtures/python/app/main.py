import os

import app.settings
import app.shapes.circle as round_shapes
from app.shapes import circle, side_count
from app.shapes.circle import Circle, area as circle_area
from helpers import double
from missing.place import nothing

from . import settings
from .shapes import Circle as Round


def run():
    disc = Circle(2)
    other = Round(3)
    print(circle_area(2), disc.total, round_shapes.PI, circle.area(1))
    print(app.settings.LIMIT, settings.LIMIT, double(side_count()))
    return os.getcwd(), nothing, other
