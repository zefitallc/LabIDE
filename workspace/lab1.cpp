#include <iostream>
#include <iomanip>
#include <windows.h>

using namespace std;

int main()
{
    system("chcp 1251 > nul");

    const int MAX_SIZE = 10;
    int a[MAX_SIZE][MAX_SIZE];
    int m, n;

    cout << "Введите размеры матрицы M и N (1 - " << MAX_SIZE << "): ";
    cin >> m >> n;

    if (m < 1 || m > MAX_SIZE || n < 1 || n > MAX_SIZE)
    {
        cout << "Ошибка: недопустимые размеры матрицы" << endl;
        return 1;
    }

    for (int i = 0; i < m; i++)
    {
        for (int j = 0; j < n; j++)
        {
            a[i][j] = (j + 1) * (j + 1);
        }
    }

    cout << "Полученная матрица:" << endl;
    for (int i = 0; i < m; i++)
    {
        for (int j = 0; j < n; j++)
        {
            cout << setw(4) << a[i][j];
        }
        cout << endl;
    }

    return 0;
}