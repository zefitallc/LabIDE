using System;
using System.Text;

class Program
{
    static void Main()
    {
        Console.InputEncoding = Encoding.UTF8;
        Console.OutputEncoding = Encoding.UTF8;

        Console.Write("Введите имя: ");
        string name = Console.ReadLine();
        Console.WriteLine("Привет, " + name + "!");

        Console.Write("A: ");
        int a = int.Parse(Console.ReadLine());
        Console.Write("B: ");
        int b = int.Parse(Console.ReadLine());
        Console.WriteLine("SUM=" + (a + b));
    }
}
