#include <iostream>

int main() {
    int num;
    std::cout << "Введите 3-значное число: ";
    std::cin >> num;

    int z1 = num / 100;
    int z2 = (num / 10) % 10;
    int z3 = num % 10;
    int num2 = z2 * 100 + z1 * 10 + z3;

    if (num2 > num) {
        std::cout << "Новое число больше: " << num2 << std::endl;
    } else {
        std::cout << "Новое число: " << num2 << std::endl;
    }

    return 0;
}
